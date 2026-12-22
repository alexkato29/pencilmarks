import confetti from "canvas-confetti"
import {
    type Action,
    apply,
    boxSingles,
    colOf,
    conflicts,
    crossable,
    DIGITS,
    defaultMode,
    type History,
    parse,
    redo,
    reduce,
    rowOf,
    type State,
    solved,
    start,
    undo,
} from "./core"
import { COLORS, drawBoard } from "./draw"

type Mode = "digit" | "note" | "pair" | "cross" | "color"
type Point = { x: number; y: number }
/** A can't be drag. It reapplies to `before`, so the whole drag is one undo step. */
type Stroke = { before: History; d: number; on: boolean; cells: number[] }
type Drag = {
    at: Point
    cell: number
    highlightBefore: number | null
    stroke: Stroke | null
}

const PUZZLE =
    "530070000600195000098000060800060003400803001700020006060000280000419005000080079"
const PAIR_COLOR = 3
const DRAG_STEP_PX = 8
const FIRST_LANDING_MS = 200
const LANDING_GAP_MS = 250
const LANDING_LENGTH_MS = 700
const MODE_KEYS: Record<string, Mode> = {
    z: "digit",
    x: "note",
    c: "pair",
    v: "color",
    d: "cross",
}
const ARROWS: Record<string, { row: number; col: number }> = {
    ArrowUp: { row: -1, col: 0 },
    ArrowDown: { row: 1, col: 0 },
    ArrowLeft: { row: 0, col: -1 },
    ArrowRight: { row: 0, col: 1 },
}

const puzzle: string = puzzleFromAddress()
const board: SVGSVGElement = find("#board", SVGSVGElement)
const pad: HTMLElement = find("#pad", HTMLElement)
const pens: HTMLElement = find("#pens", HTMLElement)
const status: HTMLElement = find("#status", HTMLElement)
const wonDialog: HTMLDialogElement = find("#won", HTMLDialogElement)

let history: History = start(loadProgress() ?? parse(puzzle))
let cursor: number | null = null
let highlight: number | null = null
let picked: Mode | null = null
let pickedSelection = ""
let penColor = 0
let hasWon: boolean = solved(history.present)
let drag: Drag | null = null
const selection = new Set<number>()
const landingTimes = new Map<number, number>()

function find<T extends Element>(selector: string, type: new () => T): T {
    const element = document.querySelector(selector)
    if (!(element instanceof type)) throw new Error(`${selector} is not on the page`)
    return element
}

/** Reads 81 digits from `?puzzle=` in the address, or falls back to the built-in one. */
function puzzleFromAddress(): string {
    const digits = new URLSearchParams(location.search).get("puzzle") ?? ""
    return /^\d{81}$/.test(digits) ? digits : PUZZLE
}

function isInRange(value: unknown, min: number, max: number): boolean {
    return Number.isInteger(value) && Number(value) >= min && Number(value) <= max
}

/**
 * Checks saved data before it is drawn into the page.
 *
 * Other pages on the same address can write to the saved board, so it is not trusted.
 */
function isSavedBoard(saved: unknown): saved is State {
    const isColor = (color: unknown): boolean => isInRange(color, 0, COLORS.length - 1)
    return (
        Array.isArray(saved) &&
        saved.length === 81 &&
        saved.every(
            (cell, i) =>
                typeof cell?.given === "boolean" &&
                isInRange(cell.value, 0, 9) &&
                (!cell.given || String(cell.value) === puzzle[i]) &&
                (cell.fill === null || isColor(cell.fill)) &&
                Array.isArray(cell.crossed) &&
                cell.crossed.every((d: unknown) => isInRange(d, 1, 9)) &&
                Object.entries(cell.notes ?? [null]).every(
                    ([d, note]) =>
                        isInRange(Number(d), 1, 9) &&
                        isColor(Object(note).color) &&
                        typeof Object(note).pair === "boolean",
                ),
        )
    )
}

/** Reads the board saved for this puzzle. The undo steps are not saved. */
function loadProgress(): State | null {
    try {
        const saved: unknown = JSON.parse(localStorage.getItem(puzzle) ?? "null")
        return isSavedBoard(saved) ? saved : null
    } catch {
        return null
    }
}

function act(...actions: Action[]): void {
    history = apply(history, ...actions)
}

/** Places `d`, then lets any singles left in its box land one after another. */
function placeInBox(cell: number, d: number): void {
    const place: Action = { type: "digit", cells: [cell], d }
    const singles = boxSingles(reduce(history.present, place), cell)
    const first = performance.now() + FIRST_LANDING_MS
    singles.forEach((single, k) => {
        landingTimes.set(single.cell, first + k * LANDING_GAP_MS)
    })
    act(place, { type: "singles", cell })
}

/** Lists how long until each digit lands, leaving out those that have finished. */
function currentLandings(): Map<number, number> {
    const now = performance.now()
    const delays = [...landingTimes].map(([i, at]): [number, number] => [i, at - now])
    return new Map(delays.filter(([, delay]) => delay > -LANDING_LENGTH_MS))
}

function currentMode(d: number | null = highlight): Mode {
    return picked ?? defaultMode(history.present, [...selection], d)
}

function isSticky(mode: Mode | null): boolean {
    return mode === "color" || mode === "cross"
}

function hasEmptySelected(): boolean {
    return [...selection].some((i) => !history.present[i].value)
}

function deselect(): void {
    selection.clear()
    cursor = null
}

function clearAll(): void {
    deselect()
    highlight = null
}

function select(i: number, keepOthers: boolean): void {
    if (!keepOthers) selection.clear()
    selection.add(i)
    cursor = i
    if (selection.size === 1) highlight = history.present[i].value || highlight
}

function unselect(i: number): void {
    selection.delete(i)
    cursor = [...selection].at(-1) ?? null
    if (!selection.size && history.present[i].value === highlight) highlight = null
}

function crossOutSelected(d: number): void {
    const { present } = history
    const cells = [...selection]
    const on = crossable(present, cells, d).some((i) => !present[i].crossed.includes(d))
    act({ type: "cross", cells, d, on })
    deselect()
    picked = null
}

function pickMode(mode: Mode): void {
    if (mode === "cross" && picked !== mode && highlight && hasEmptySelected())
        crossOutSelected(highlight)
    else picked = isSticky(mode) && picked === mode ? null : mode
}

function pickPen(color: number): void {
    penColor = color
    if (picked === "color") act({ type: "fill", cells: [...selection], color })
}

function enterDigit(d: number, mode: Mode = currentMode(d)): void {
    const cells = [...selection]
    if (!cells.length || (mode !== "color" && !hasEmptySelected())) {
        highlight = highlight === d ? null : d
        return
    }
    switch (mode) {
        case "digit":
            if (cells.length === 1) placeInBox(cells[0], d)
            else act({ type: "digit", cells, d })
            highlight = d
            break
        case "note":
            act({ type: "note", cells, d, color: penColor })
            break
        case "pair":
            act({ type: "pair", cells, d, color: penColor || PAIR_COLOR })
            deselect()
            break
        case "cross":
            crossOutSelected(d)
            break
        case "color":
            if (d <= COLORS.length) act({ type: "fill", cells, color: d - 1 })
            break
    }
}

function moveCursor({ row, col }: { row: number; col: number }, extend: boolean): void {
    const next =
        cursor === null
            ? 0
            : ((rowOf(cursor) + row + 9) % 9) * 9 + ((colOf(cursor) + col + 9) % 9)
    select(next, extend)
}

/** Announces a win once, after the last digit has landed. */
function checkWin(landings: Map<number, number>): void {
    if (!solved(history.present)) hasWon = false
    else if (landings.size)
        setTimeout(render, Math.max(...landings.values()) + LANDING_LENGTH_MS)
    else if (!hasWon) {
        hasWon = true
        celebrate()
    }
}

function celebrate(): void {
    clearAll()
    wonDialog.showModal()
    for (const x of [0.1, 0.9])
        confetti({
            particleCount: 140,
            spread: 100,
            startVelocity: 55,
            origin: { x, y: 0.7 },
        })
}

function statusText(): string {
    const clashes = conflicts(history.present).size
    const left = history.present.filter((cell) => !cell.value).length
    if (clashes) return `${clashes} cells clash`
    return hasWon ? "Solved!" : `${left} cells left`
}

function setPressed(button: HTMLElement, isPressed: boolean): void {
    button.setAttribute("aria-pressed", String(isPressed))
}

function renderControls(): void {
    const mode = currentMode()
    for (const button of document.querySelectorAll<HTMLElement>("[data-mode]"))
        setPressed(button, button.dataset.mode === mode)
    for (const button of pens.querySelectorAll("button"))
        setPressed(button, Number(button.dataset.pen) === penColor)
    for (const button of pad.querySelectorAll("button")) {
        const d = Number(button.dataset.digit)
        const placed = history.present.filter((cell) => cell.value === d).length
        const color = mode === "color" ? COLORS[d - 1] : undefined
        setPressed(button, d === highlight)
        button.classList.toggle("done", placed === 9)
        button.style.background = color ? `${color.hex}4D` : ""
    }
    find("#undo", HTMLButtonElement).disabled = !history.past.length
    find("#redo", HTMLButtonElement).disabled = !history.future.length
    find("#cross-label", HTMLElement).textContent = `Can't be ${highlight ?? ""}`.trim()
    status.textContent = statusText()
    status.classList.toggle("solved", hasWon)
}

function render(): void {
    const landings = currentLandings()
    checkWin(landings)

    const selected = [...selection].join()
    if (selected !== pickedSelection && !isSticky(picked)) picked = null
    pickedSelection = selected

    localStorage.setItem(puzzle, JSON.stringify(history.present))
    board.innerHTML = drawBoard({
        state: history.present,
        selection,
        cursor,
        highlight,
        won: hasWon,
        landings,
    })
    renderControls()
}

function cellAt({ x, y }: Point): number {
    const toBoard = board.getScreenCTM()?.inverse()
    const at = new DOMPoint(x, y).matrixTransform(toBoard)
    const index = (k: number): number => Math.min(8, Math.max(0, Math.floor(k / 100)))
    return index(at.y) * 9 + index(at.x)
}

function applyStroke({ before, cells, d, on }: Stroke): void {
    history = apply(before, { type: "cross", cells, d, on })
}

function startDrag(event: PointerEvent): void {
    const at = { x: event.clientX, y: event.clientY }
    const cell = cellAt(at)
    const { value, crossed } = history.present[cell]
    drag = { at, cell, highlightBefore: highlight, stroke: null }
    if (picked === "cross" && highlight && !value) {
        deselect()
        const on = !crossed.includes(highlight)
        drag.stroke = { before: history, d: highlight, on, cells: [cell] }
        applyStroke(drag.stroke)
    } else if (selection.has(cell)) unselect(cell)
    else select(cell, event.shiftKey || event.metaKey || event.ctrlKey)
    render()
}

/** Visits every cell between the last point and this one, since a fast drag skips some. */
function continueDrag(event: PointerEvent): void {
    if (!drag) return
    if (!event.buttons) {
        endDrag()
        return
    }
    const { at, stroke, highlightBefore } = drag
    const dx = event.clientX - at.x
    const dy = event.clientY - at.y
    const steps = Math.ceil(Math.hypot(dx, dy) / DRAG_STEP_PX)
    for (let k = 1; k <= steps; k++) {
        const cell = cellAt({ x: at.x + (dx * k) / steps, y: at.y + (dy * k) / steps })
        if (cell === drag.cell) continue
        drag.cell = cell
        if (stroke) stroke.cells.push(cell)
        else {
            select(cell, true)
            highlight = highlightBefore
        }
    }
    if (stroke) applyStroke(stroke)
    drag.at = { x: event.clientX, y: event.clientY }
    render()
}

function endDrag(): void {
    if (drag?.stroke) picked = null
    drag = null
    render()
}

/**
 * Clears everything after a press outside the board and controls.
 *
 * Must run in the capture phase. Pressing the board redraws it, which detaches the
 * pressed cell, so afterwards every press looks like it was outside.
 */
function clearWhenOutside(event: PointerEvent): void {
    if (event.target instanceof Element && event.target.closest("#board, aside")) return
    clearAll()
    render()
}

function handleButton(event: MouseEvent): void {
    const button = event.target instanceof Element && event.target.closest("button")
    if (!button) return
    const { mode, digit, pen } = button.dataset
    const pickedMode = Object.values(MODE_KEYS).find((name) => name === mode)
    if (pickedMode) pickMode(pickedMode)
    else if (digit) enterDigit(Number(digit))
    else if (pen) pickPen(Number(pen))
    else if (button.id === "autofill") act({ type: "autofill", color: penColor })
    else if (button.id === "undo") history = undo(history)
    else if (button.id === "redo") history = redo(history)
    else if (button.id === "restart") act({ type: "restart" })
    else if (button.id === "erase") act({ type: "erase", cells: [...selection] })
    render()
}

function handleKey(event: KeyboardEvent): void {
    if (wonDialog.open) return
    const key = event.key.toLowerCase()
    const hasCommand = event.metaKey || event.ctrlKey
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1]
    if (hasCommand && key !== "z") return

    if (key === "u" || (hasCommand && !event.shiftKey)) history = undo(history)
    else if (key === "r" || hasCommand) history = redo(history)
    else if (digit) enterDigit(Number(digit), event.shiftKey ? "note" : undefined)
    else if (ARROWS[event.key]) moveCursor(ARROWS[event.key], event.shiftKey)
    else if (key === "backspace" || key === "delete")
        act({ type: "erase", cells: [...selection] })
    else if (key === "escape") clearAll()
    else if (MODE_KEYS[key]) pickMode(MODE_KEYS[key])
    else return
    event.preventDefault()
    render()
}

pad.innerHTML = DIGITS.map((d) => `<button data-digit="${d}">${d}</button>`).join("")
pens.innerHTML = COLORS.map(
    ({ name, hex }, i) =>
        `<button data-pen="${i}" style="background:${hex}" aria-label="${name}"></button>`,
).join("")

board.addEventListener("pointerdown", startDrag)
board.addEventListener("pointermove", continueDrag)
for (const type of [
    "mousedown",
    "selectstart",
    "dragstart",
    "contextmenu",
    "webkitmouseforcewillbegin",
])
    board.addEventListener(type, (event) => event.preventDefault())
addEventListener("pointerup", endDrag)
addEventListener("pointerdown", clearWhenOutside, { capture: true })
addEventListener("keydown", handleKey)
find("aside", HTMLElement).addEventListener("click", handleButton)

render()

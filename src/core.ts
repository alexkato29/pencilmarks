export type Note = { color: number; pair: boolean }
export type Cell = {
    given: boolean
    value: number
    notes: Record<number, Note>
    crossed: number[]
    fill: number | null
}
/** The 81 cells of a grid, row by row. An empty cell has the value 0. */
export type State = Cell[]
export type History = { past: State[]; present: State; future: State[] }
export type Action =
    | { type: "digit"; cells: number[]; d: number }
    | { type: "singles"; cell: number }
    | { type: "note"; cells: number[]; d: number; color: number }
    | { type: "pair"; cells: number[]; d: number; color: number }
    | { type: "cross"; cells: number[]; d: number; on: boolean }
    | { type: "fill"; cells: number[]; color: number }
    | { type: "erase"; cells: number[] }
    | { type: "autofill"; color: number }
    | { type: "restart" }

export const DIGITS: number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9]
const INDICES: number[] = [...Array(81).keys()]

/** For each cell, the 20 others in its row, column or box. */
export const PEERS: number[][] = INDICES.map((i) =>
    INDICES.filter(
        (j) =>
            j !== i &&
            (rowOf(j) === rowOf(i) || colOf(j) === colOf(i) || boxOf(j) === boxOf(i)),
    ),
)

export function rowOf(i: number): number {
    return Math.floor(i / 9)
}

export function colOf(i: number): number {
    return i % 9
}

function boxOf(i: number): number {
    return Math.floor(rowOf(i) / 3) * 3 + Math.floor(colOf(i) / 3)
}

/** Reads a grid from 81 digits, row by row, with 0 for an empty cell. */
export function parse(digits: string): State {
    return [...digits].map((ch) => ({
        given: ch !== "0",
        value: Number(ch),
        notes: {},
        crossed: [],
        fill: null,
    }))
}

function sees(state: State, i: number, d: number): boolean {
    return PEERS[i].some((j) => state[j].value === d)
}

/** Lists the digits that row, column and box allow and that are not crossed out. */
export function candidates(state: State, i: number): number[] {
    return DIGITS.filter((d) => !sees(state, i, d) && !state[i].crossed.includes(d))
}

/** Keeps the empty cells where row, column and box allow `d`, crossed out or not. */
export function crossable(state: State, cells: number[], d: number): number[] {
    return cells.filter((i) => !state[i].value && !sees(state, i, d))
}

/**
 * Picks what a digit key writes when the player has not chosen a mode.
 *
 * Two cells of one box that can hold the digit make a pair (Snyder notation).
 *
 * @param d - The digit to place, or null to count every empty cell as able to hold it.
 */
export function defaultMode(
    state: State,
    cells: number[],
    d: number | null,
): "digit" | "note" | "pair" {
    if (cells.length < 2) return "digit"
    const spots = cells.filter(
        (i) => !state[i].value && (d === null || candidates(state, i).includes(d)),
    )
    return spots.length === 2 && boxOf(spots[0]) === boxOf(spots[1]) ? "pair" : "note"
}

/** Finds every cell whose digit is repeated in its row, column or box. */
export function conflicts(state: State): Set<number> {
    return new Set(
        INDICES.filter((i) => state[i].value && sees(state, i, state[i].value)),
    )
}

export function solved(state: State): boolean {
    return state.every((cell) => cell.value) && !conflicts(state).size
}

function edit(state: State, cells: number[], change: (cell: Cell) => Cell): State {
    return state.map((cell, i) => (cells.includes(i) ? change(cell) : cell))
}

function withNote(cell: Cell, d: number, note: Note): Cell {
    return { ...cell, notes: { ...cell.notes, [d]: note } }
}

function withCross(cell: Cell, d: number): Cell {
    return cell.crossed.includes(d) ? cell : { ...cell, crossed: [...cell.crossed, d] }
}

function withoutCross(cell: Cell, d: number): Cell {
    return { ...cell, crossed: cell.crossed.filter((other) => other !== d) }
}

function withoutMarks(cell: Cell, d: number): Cell {
    const { [d]: _, ...notes } = cell.notes
    return { ...withoutCross(cell, d), notes }
}

function placeDigit(state: State, cells: number[], d: number): State {
    const empty = cells.filter((i) => !state[i].value)
    const seen = empty.flatMap((i) => PEERS[i]).filter((i) => !empty.includes(i))
    const placed = edit(state, empty, (cell) => ({ ...cell, value: d }))
    return edit(placed, seen, (cell) => withoutMarks(cell, d))
}

/**
 * Lists the digits that finish the box around `cell`, in the order to place them.
 *
 * Each is the only candidate left in its cell once the ones before it are placed.
 * Nothing is listed while any digits clash, since a candidate could then be wrong.
 */
export function boxSingles(state: State, cell: number): { cell: number; d: number }[] {
    if (conflicts(state).size) return []
    for (const i of INDICES) {
        if (state[i].value || boxOf(i) !== boxOf(cell)) continue
        const [d, ...others] = candidates(state, i)
        if (d && !others.length)
            return [{ cell: i, d }, ...boxSingles(placeDigit(state, [i], d), cell)]
    }
    return []
}

/** Steps `d` from blank to noted to crossed out and back to blank. */
function cycleNote(state: State, cells: number[], d: number, color: number): State {
    const spots = crossable(state, cells, d)
    const live = spots.filter((i) => !state[i].crossed.includes(d))
    const isNoted = ({ notes }: Cell): boolean =>
        d in notes && (notes[d].pair || notes[d].color === color)

    if (!live.length) return edit(state, spots, (cell) => withoutMarks(cell, d))
    if (live.every((i) => isNoted(state[i])))
        return edit(state, live, (cell) => withCross(cell, d))
    return edit(state, live, (cell) =>
        isNoted(cell) ? cell : withNote(cell, d, { color, pair: false }),
    )
}

/** Marks `d` as a pair, or turns it back into a plain note if it already is one. */
function togglePair(state: State, cells: number[], d: number, color: number): State {
    const spots = crossable(state, cells, d)
    const live = spots.filter((i) => !state[i].crossed.includes(d))
    const isPaired = live.length > 0 && live.every((i) => state[i].notes[d]?.pair)
    const note = isPaired ? { color: 0, pair: false } : { color, pair: true }
    return edit(state, live.length ? live : spots, (cell) =>
        withNote(withoutCross(cell, d), d, note),
    )
}

function toggleFill(state: State, cells: number[], color: number): State {
    const isFilled = cells.every((i) => state[i].fill === color)
    return edit(state, cells, (cell) => ({ ...cell, fill: isFilled ? null : color }))
}

/** Clears the placed digits, or every mark and color if there are none. */
function erase(state: State, cells: number[]): State {
    const placed = cells.filter((i) => state[i].value && !state[i].given)
    return placed.length
        ? edit(state, placed, (cell) => ({ ...cell, value: 0 }))
        : edit(state, cells, (cell) => ({
              ...cell,
              notes: {},
              crossed: [],
              fill: null,
          }))
}

/** Adds every missing candidate and keeps the notes that are already there. */
function autofill(state: State, color: number): State {
    return state.map((cell, i) => {
        if (cell.value) return cell
        const missing = candidates(state, i).filter((d) => !(d in cell.notes))
        return missing.reduce((c, d) => withNote(c, d, { color, pair: false }), cell)
    })
}

function restart(state: State): State {
    return parse(state.map((cell) => (cell.given ? cell.value : 0)).join(""))
}

/** Builds the state after an action. The given state is left unchanged. */
export function reduce(state: State, action: Action): State {
    switch (action.type) {
        case "digit":
            return placeDigit(state, action.cells, action.d)
        case "singles":
            return boxSingles(state, action.cell).reduce(
                (next, { cell, d }) => placeDigit(next, [cell], d),
                state,
            )
        case "note":
            return cycleNote(state, action.cells, action.d, action.color)
        case "pair":
            return togglePair(state, action.cells, action.d, action.color)
        case "cross":
            return edit(state, crossable(state, action.cells, action.d), (cell) =>
                (action.on ? withCross : withoutCross)(cell, action.d),
            )
        case "fill":
            return toggleFill(state, action.cells, action.color)
        case "erase":
            return erase(state, action.cells)
        case "autofill":
            return autofill(state, action.color)
        case "restart":
            return restart(state)
    }
}

export function start(state: State): History {
    return { past: [], present: state, future: [] }
}

/** Runs actions as one undo step, or returns the same history if nothing changed. */
export function apply(history: History, ...actions: Action[]): History {
    const { past, present } = history
    const next = actions.reduce(reduce, present)
    return JSON.stringify(next) === JSON.stringify(present)
        ? history
        : { past: [...past, present], present: next, future: [] }
}

export function undo(history: History): History {
    const { past, present, future } = history
    const previous = past.at(-1)
    return previous
        ? { past: past.slice(0, -1), present: previous, future: [present, ...future] }
        : history
}

export function redo(history: History): History {
    const { past, present, future } = history
    const [next, ...rest] = future
    return next ? { past: [...past, present], present: next, future: rest } : history
}

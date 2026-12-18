import {
    type Cell,
    candidates,
    colOf,
    conflicts,
    DIGITS,
    PEERS,
    rowOf,
    type State,
} from "./core"

export type View = {
    state: State
    selection: Set<number>
    cursor: number | null
    highlight: number | null
    won: boolean
    /** Milliseconds until each automatic digit lands, negative once it has started. */
    landings: Map<number, number>
}

/** The note and cell colors, stored in the state by index. */
export const COLORS: { name: string; hex: string }[] = [
    { name: "Graphite", hex: "#56616D" },
    { name: "Red", hex: "#D7263D" },
    { name: "Orange", hex: "#E07A00" },
    { name: "Green", hex: "#1E8E5A" },
    { name: "Teal", hex: "#0B8FA3" },
    { name: "Violet", hex: "#7A3FD1" },
]

const GRID: string = [
    { name: "thin", at: [1, 2, 4, 5, 7, 8] },
    { name: "thick", at: [0, 3, 6, 9] },
]
    .map(({ name, at }) => {
        const path = at.map((k) => `M${k * 100} 0V900M0 ${k * 100}H900`).join("")
        return `<path class="${name}" d="${path}"/>`
    })
    .join("")

/** Gives each digit its own spot in a 100 by 100 cell: 123, then 456, then 789. */
function markSpot(d: number): { x: number; y: number } {
    const spots = [20, 50, 80]
    return { x: spots[(d - 1) % 3], y: spots[Math.floor((d - 1) / 3)] }
}

function drawMarks(cell: Cell, highlight: number | null): string {
    const digits = DIGITS.filter((d) => d in cell.notes || cell.crossed.includes(d))
    return digits
        .map((d) => {
            const { x, y } = markSpot(d)
            if (cell.crossed.includes(d))
                return (
                    `<text class="note crossed" x="${x}" y="${y}">${d}</text>` +
                    `<path class="strike" d="M${x - 9} ${y + 9}l18 -18"/>`
                )
            const { color, pair } = cell.notes[d]
            const name = `note${pair ? " pair" : ""}${d === highlight ? " on" : ""}`
            const { hex } = COLORS[color]
            return `<text class="${name}" x="${x}" y="${y}" fill="${hex}">${d}</text>`
        })
        .join("")
}

function tintOf(view: View, i: number, clashes: boolean): string {
    const { state, cursor, highlight, won } = view
    const { value } = state[i]
    if (clashes) return "bad"
    if (highlight) {
        if (value === highlight) return "hit"
        return !value && candidates(state, i).includes(highlight) ? "" : "shut"
    }
    if (won) return "done"
    return cursor !== null && PEERS[cursor].includes(i) ? "peer" : ""
}

function drawCell(view: View, i: number, clashes: boolean): string {
    const cell = view.state[i]
    const tint = tintOf(view, i, clashes)
    const square = 'width="100" height="100"'
    const landing = view.landings.get(i)
    const lands = landing !== undefined
    const delay = lands ? ` style="animation-delay:${Math.round(landing)}ms"` : ""
    const name = `value${cell.given ? " given" : ""}${clashes ? " clash" : ""}${lands ? " landing" : ""}`
    return [
        `<g transform="translate(${colOf(i) * 100} ${rowOf(i) * 100})">`,
        `<rect class="cell" ${square}/>`,
        cell.fill === null
            ? ""
            : `<rect ${square} fill="${COLORS[cell.fill].hex}" fill-opacity=".3"/>`,
        tint && `<rect class="${tint}" ${square}/>`,
        cell.value && lands ? `<rect class="glow"${delay} ${square}/>` : "",
        cell.value
            ? `<g transform="translate(50 52)"><text class="${name}"${delay}>${cell.value}</text></g>`
            : drawMarks(cell, view.highlight),
        "</g>",
    ].join("")
}

function drawOutlines({ state, selection, highlight }: View, i: number): string {
    const x = colOf(i) * 100
    const y = rowOf(i) * 100
    const { value, notes, crossed } = state[i]
    const isMarked = highlight !== null && !value && !crossed.includes(highlight)
    const note = isMarked ? notes[highlight] : undefined
    const pair = note?.pair
        ? `<rect class="pair-outline" x="${x + 6}" y="${y + 6}" width="88" height="88" rx="8" stroke="${COLORS[note.color].hex}"/>`
        : ""
    const selected = selection.has(i)
        ? `<rect class="sel" x="${x + 5}" y="${y + 5}" width="90" height="90"/>`
        : ""
    return pair + selected
}

/** Draws the board as SVG markup, 900 by 900, with the outlines above the grid lines. */
export function drawBoard(view: View): string {
    const clashes = conflicts(view.state)
    const cells = view.state.map((_, i) => drawCell(view, i, clashes.has(i)))
    const outlines = view.state.map((_, i) => drawOutlines(view, i))
    return [...cells, GRID, ...outlines].join("")
}

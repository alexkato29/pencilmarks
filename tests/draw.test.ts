import { expect, test } from "vitest"
import { DIGITS, parse, reduce } from "../src/core"
import { drawBoard } from "../src/draw"

function markPositions(digits: number[]): Record<string, string> {
    const state = digits.reduce(
        (s, d) => reduce(s, { type: "note", cells: [0], d, color: 0 }),
        parse("0".repeat(81)),
    )
    const svg = drawBoard({
        state,
        selection: new Set(),
        cursor: null,
        highlight: null,
        won: false,
        landings: new Map(),
    })
    const marks = svg.matchAll(/class="note" x="(\d+)" y="(\d+)"[^>]*>(\d)/g)
    return Object.fromEntries([...marks].map(([, x, y, d]) => [d, `${x},${y}`]))
}

test("notes sit in rows of 123, 456 and 789", () => {
    expect(markPositions(DIGITS)).toEqual({
        1: "20,20",
        2: "50,20",
        3: "80,20",
        4: "20,50",
        5: "50,50",
        6: "80,50",
        7: "20,80",
        8: "50,80",
        9: "80,80",
    })
})

test.each(DIGITS)("a lone %i sits in the same spot as in a full cell", (d) => {
    expect(markPositions([d])[d]).toBe(markPositions(DIGITS)[d])
})

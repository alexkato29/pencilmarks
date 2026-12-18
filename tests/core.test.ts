import {
    type Arbitrary,
    array,
    assert,
    boolean,
    constant,
    constantFrom,
    integer,
    oneof,
    property,
    record,
    sample,
    shuffledSubarray,
    tuple,
    uniqueArray,
} from "fast-check"
import { expect, test } from "vitest"
import {
    type Action,
    apply,
    boxSingles,
    candidates,
    conflicts,
    defaultMode,
    type History,
    PEERS,
    parse,
    redo,
    reduce,
    type State,
    solved,
    start,
    undo,
} from "../src/core"

const PUZZLE =
    "530070000600195000098000060800060003400803001700020006060000280000419005000080079"
const SOLUTION =
    "534678912672195348198342567859761423426853791713924856961537284287419635345286179"
const RUNS = { seed: 0, numRuns: 300 }
const PLAIN = { color: 0, pair: false }
const PAIR = { color: 3, pair: true }
const AUTOFILL: Action = { type: "autofill", color: 0 }

const INDICES: number[] = [...Array(81).keys()]
const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9]

const anyIndex = integer({ min: 0, max: 80 })
const anyCells = uniqueArray(anyIndex, { minLength: 1, maxLength: 9 })
const anyDigit = integer({ min: 1, max: 9 })
const anyColor = integer({ min: 0, max: 5 })
const anyRelabeling = shuffledSubarray(DIGITS, { minLength: 9 })
const anyAction: Arbitrary<Action> = oneof(
    record({ type: constant("digit"), cells: anyCells, d: anyDigit }),
    record({ type: constant("singles"), cell: anyIndex }),
    record({ type: constant("note"), cells: anyCells, d: anyDigit, color: anyColor }),
    record({ type: constant("pair"), cells: anyCells, d: anyDigit, color: anyColor }),
    record({ type: constant("cross"), cells: anyCells, d: anyDigit, on: boolean() }),
    record({ type: constant("fill"), cells: anyCells, color: anyColor }),
    record({ type: constant("erase"), cells: anyCells }),
    record({ type: constant("autofill"), color: anyColor }),
    record({ type: constant("restart") }),
)
const anyActions = array(anyAction, { maxLength: 25 })
const anyRowOrders = array(anyRelabeling, { minLength: 9, maxLength: 9 })
const rowOrders: number[][][] = await sample(anyRowOrders, { seed: 0, numRuns: 20 })
const anySolution: Arbitrary<string> = constantFrom(
    SOLUTION,
    ...rowOrders.map((orders) => solve("0".repeat(81), orders)),
)
const anyPuzzle: Arbitrary<string> = tuple(anySolution, uniqueArray(anyIndex)).map(
    ([solution, blanks]) => blank(solution, blanks),
)
const anyGame: Arbitrary<State> = tuple(anyPuzzle, anyActions).map(
    ([puzzle, actions]) => actions.reduce(reduce, parse(puzzle)),
)

function blank(digits: string, blanks: number[]): string {
    return [...digits].map((ch, i) => (blanks.includes(i) ? "0" : ch)).join("")
}

/** Lists what row, column and box allow, worked out separately from the app. */
function allowed(digits: string, i: number): number[] {
    const row = Math.floor(i / 9)
    const col = i % 9
    const corner = (row - (row % 3)) * 9 + col - (col % 3)
    const seen = [0, 1, 2, 3, 4, 5, 6, 7, 8].flatMap((k) => [
        digits[row * 9 + k],
        digits[k * 9 + col],
        digits[corner + Math.floor(k / 3) * 9 + (k % 3)],
    ])
    return DIGITS.filter((d) => !seen.includes(String(d)))
}

/** Fills the empty cells, trying digits in each row's own order, or returns "". */
function solve(digits: string, rowOrders: number[][]): string {
    const i = digits.indexOf("0")
    if (i < 0) return digits
    const options = allowed(digits, i)
    for (const d of rowOrders[Math.floor(i / 9)]) {
        if (!options.includes(d)) continue
        const filled = solve(digits.slice(0, i) + d + digits.slice(i + 1), rowOrders)
        if (filled) return filled
    }
    return ""
}

function digit(cells: number[], d: number): Action {
    return { type: "digit", cells, d }
}

function note(cells: number[], d: number, color = 0): Action {
    return { type: "note", cells, d, color }
}

function pair(cells: number[], d: number): Action {
    return { type: "pair", cells, d, color: PAIR.color }
}

function cross(cells: number[], d: number, on = true): Action {
    return { type: "cross", cells, d, on }
}

function erase(cells: number[]): Action {
    return { type: "erase", cells }
}

function play(...actions: Action[]): State {
    return actions.reduce(reduce, parse(PUZZLE))
}

function relabel(digits: string, labels: number[]): string {
    return [...digits].map((ch) => (ch === "0" ? ch : labels[Number(ch) - 1])).join("")
}

function transpose(digits: string): string {
    return INDICES.map((i) => digits[(i % 9) * 9 + Math.floor(i / 9)]).join("")
}

function marks(state: State, i: number): (number | string)[] {
    return [
        ...Object.keys(state[i].notes).map(Number),
        ...state[i].crossed.map((d) => `x${d}`),
    ]
}

test("every cell sees exactly 20 other cells", () => {
    expect(PEERS.map((peers) => new Set(peers).size)).toEqual(Array(81).fill(20))
})

test("if one cell sees another, the other sees it back", async () => {
    await assert(
        property(anyIndex, anyIndex, (i, j) => {
            expect(PEERS[i].includes(j)).toBe(PEERS[j].includes(i))
        }),
        RUNS,
    )
})

test("the third cell of the first row can be 1, 2 or 4", () => {
    expect(candidates(parse(PUZZLE), 2)).toEqual([1, 2, 4])
})

test("candidates match a separate simple checker on any puzzle", async () => {
    await assert(
        property(anyPuzzle, (puzzle) => {
            const state = parse(puzzle)

            for (const i of INDICES.filter((k) => puzzle[k] === "0")) {
                expect(candidates(state, i)).toEqual(allowed(puzzle, i))
            }
        }),
        RUNS,
    )
})

test("blanking any cells of a solved grid keeps their true digits possible", async () => {
    await assert(
        property(anySolution, uniqueArray(anyIndex), (solution, blanks) => {
            const state = parse(blank(solution, blanks))

            for (const i of blanks) {
                expect(candidates(state, i)).toContain(Number(solution[i]))
            }
        }),
        RUNS,
    )
})

test("swapping rows with columns swaps the candidates the same way", async () => {
    await assert(
        property(anyPuzzle, anyIndex, (puzzle, i) => {
            const mirror = (i % 9) * 9 + Math.floor(i / 9)

            const flipped = parse(transpose(puzzle))

            expect(candidates(flipped, mirror)).toEqual(candidates(parse(puzzle), i))
        }),
        RUNS,
    )
})

test("a crossed out digit is no longer a candidate", () => {
    expect(candidates(play(cross([2], 4)), 2)).toEqual([1, 2])
})

test("two equal digits in one row both clash", () => {
    expect(conflicts(play(digit([2], 5)))).toEqual(new Set([0, 2]))
})

test("a solved grid stays solved when its digits are relabeled", async () => {
    await assert(
        property(anySolution, anyRelabeling, (solution, labels) => {
            expect(solved(parse(relabel(solution, labels)))).toBe(true)
        }),
        RUNS,
    )
})

test("a solved grid with any one digit changed is not solved", async () => {
    await assert(
        property(
            anySolution,
            anyIndex,
            integer({ min: 0, max: 9 }),
            (solution, i, d) => {
                const changed = solution.slice(0, i) + d + solution.slice(i + 1)

                expect(solved(parse(changed))).toBe(changed === solution)
            },
        ),
        RUNS,
    )
})

test("no action changes a given digit", async () => {
    await assert(
        property(anyPuzzle, anyActions, (puzzle, actions) => {
            const state = actions.reduce(reduce, parse(puzzle))

            for (const i of INDICES.filter((k) => puzzle[k] !== "0")) {
                expect(state[i].value).toBe(Number(puzzle[i]))
            }
        }),
        RUNS,
    )
})

test("only erasing or starting over changes a digit that is already placed", async () => {
    await assert(
        property(anyGame, anyAction, (state, action) => {
            const next = reduce(state, action)

            if (action.type === "erase" || action.type === "restart") return
            state.forEach((cell, i) => {
                if (cell.value) expect(next[i].value).toBe(cell.value)
            })
        }),
        RUNS,
    )
})

test("no action changes the state it was given", async () => {
    await assert(
        property(anyGame, anyAction, (state, action) => {
            const before = structuredClone(state)

            reduce(state, action)

            expect(state).toEqual(before)
        }),
        RUNS,
    )
})

test("the order cells were selected in does not matter", async () => {
    await assert(
        property(anyGame, anyAction, (state, action) => {
            if (!("cells" in action)) return
            const reversed = { ...action, cells: action.cells.toReversed() }

            expect(reduce(state, reversed)).toEqual(reduce(state, action))
        }),
        RUNS,
    )
})

test("a placed digit leaves no note or cross out of itself in cells that see it", async () => {
    await assert(
        property(anyGame, anyIndex, anyDigit, (state, i, d) => {
            const next = reduce(state, digit([i], d))

            if (state[i].value) return
            for (const j of PEERS[i]) {
                expect(Object.keys(next[j].notes)).not.toContain(String(d))
                expect(next[j].crossed).not.toContain(d)
            }
        }),
        RUNS,
    )
})

test("placing a digit leaves cross outs of other digits and distant cells alone", () => {
    const sameRow = 8
    const distant = 50

    const state = play(cross([sameRow, distant], 4), cross([sameRow], 2), digit([2], 4))

    expect(state[sameRow].crossed).toEqual([2])
    expect(state[distant].crossed).toEqual([4])
})

test("the last empty cell of a box is filled with the missing digit", () => {
    const state = parse(blank(SOLUTION, [2]))

    expect(boxSingles(state, 0)).toEqual([{ cell: 2, d: 4 }])
})

test("singles are placed in reading order when all of them are ready", () => {
    const state = parse(blank(SOLUTION, [20, 2, 10]))

    expect(boxSingles(state, 0).map(({ cell }) => cell)).toEqual([2, 10, 20])
})

test("every single placed was the only candidate left at its turn", async () => {
    await assert(
        property(anyGame, anyIndex, (state, cell) => {
            let turn = state
            for (const single of boxSingles(state, cell)) {
                expect(candidates(turn, single.cell)).toEqual([single.d])
                turn = reduce(turn, digit([single.cell], single.d))
            }
        }),
        RUNS,
    )
})

test("filling singles leaves none behind in the box and no digit outside it", async () => {
    await assert(
        property(anyPuzzle, anyIndex, (puzzle, cell) => {
            const state = parse(puzzle)

            const next = reduce(state, { type: "singles", cell })

            const boxOf = (i: number): string =>
                `${Math.floor(i / 27)},${Math.floor((i % 9) / 3)}`
            for (const i of INDICES.filter((k) => !next[k].value)) {
                if (boxOf(i) === boxOf(cell))
                    expect(candidates(next, i).length).toBeGreaterThan(1)
            }
            for (const i of INDICES.filter((k) => boxOf(k) !== boxOf(cell))) {
                expect(next[i].value).toBe(state[i].value)
            }
        }),
        RUNS,
    )
})

test("filling singles in a correct grid only places correct digits", async () => {
    await assert(
        property(
            anySolution,
            uniqueArray(anyIndex),
            anyIndex,
            (solution, blanks, cell) => {
                for (const single of boxSingles(parse(blank(solution, blanks)), cell)) {
                    expect(single.d).toBe(Number(solution[single.cell]))
                }
            },
        ),
        RUNS,
    )
})

test("no singles are filled while digits clash", () => {
    const state = reduce(parse(blank(SOLUTION, [2, 80])), digit([80], 1))

    expect(boxSingles(state, 0)).toEqual([])
})

test("a digit and the singles after it are one undo step", () => {
    const before = start(parse(blank(SOLUTION, [1, 2])))

    const after = apply(before, digit([1], 3), { type: "singles", cell: 1 })

    expect(after.present[2].value).toBe(4)
    expect(undo(after).present).toEqual(before.present)
})

test("a digit is never crossed out twice in one cell", async () => {
    await assert(
        property(anyGame, (state) => {
            for (const { crossed } of state) {
                expect(new Set(crossed).size).toBe(crossed.length)
            }
        }),
        RUNS,
    )
})

test("fill in candidates gives every empty cell all of its candidates", async () => {
    await assert(
        property(anyGame, (state) => {
            const filled = reduce(state, AUTOFILL)

            state.forEach((cell, i) => {
                if (cell.value) return
                expect(Object.keys(filled[i].notes).map(Number)).toEqual(
                    expect.arrayContaining(candidates(state, i)),
                )
            })
        }),
        RUNS,
    )
})

test("fill in candidates keeps every existing note and cross out", async () => {
    await assert(
        property(anyGame, (state) => {
            const filled = reduce(state, AUTOFILL)

            state.forEach((cell, i) => {
                expect(filled[i].notes).toMatchObject(cell.notes)
                expect(filled[i].crossed).toEqual(cell.crossed)
            })
        }),
        RUNS,
    )
})

test("fill in candidates does not bring back a crossed out digit", () => {
    expect(play(cross([2], 4), AUTOFILL)[2].notes).toEqual({ 1: PLAIN, 2: PLAIN })
})

test("fill in candidates restores notes lost to a digit placed by mistake", () => {
    const mistake = play(AUTOFILL, digit([2], 1), erase([2]))

    expect(reduce(mistake, AUTOFILL)).toEqual(play(AUTOFILL))
})

test("erasing a placed digit keeps its notes, erasing again clears them", () => {
    const once = play(note([2], 4), digit([2], 1), erase([2]))

    expect([once[2].value, marks(once, 2)]).toEqual([0, [4]])
    expect(marks(reduce(once, erase([2])), 2)).toEqual([])
})

test("repeating a note goes from noted to crossed out to blank", () => {
    const four = note([2], 4)

    expect(marks(play(four), 2)).toEqual([4])
    expect(play(four, four)[2].crossed).toEqual([4])
    expect(marks(play(four, four, four), 2)).toEqual([])
})

test("repeating a note in another color recolors it", () => {
    expect(play(note([2], 1, 1), note([2], 1, 2))[2].notes).toEqual({
        1: { color: 2, pair: false },
    })
})

test("a note or cross out only lands where row, column and box allow it", () => {
    for (const action of [note([12, 15, 16, 17], 7), cross([12, 15, 16, 17], 7)]) {
        const state = play(action)

        expect([12, 15, 16, 17].map((i) => marks(state, i).length)).toEqual([
            0, 1, 0, 1,
        ])
    }
})

test("marking a pair leaves the other notes alone", () => {
    const state = play(AUTOFILL, pair([10, 11], 7))

    expect(state[10].notes).toEqual({ 2: PLAIN, 4: PLAIN, 7: PAIR })
    expect(state[11].notes).toEqual({ 2: PLAIN, 4: PLAIN, 7: PAIR })
})

test("marking the same pair again turns it back into plain notes", () => {
    expect(play(pair([10, 11], 7), pair([10, 11], 7))[10].notes).toEqual({ 7: PLAIN })
})

test("marking a pair skips a crossed out cell", () => {
    const state = play(cross([16], 4), pair([15, 16, 17], 4))

    expect([15, 16, 17].map((i) => marks(state, i))).toEqual([[4], ["x4"], [4]])
})

test("crossing out and back restores the original marks", async () => {
    await assert(
        property(anyGame, anyCells, anyDigit, (state, cells, d) => {
            const clean = cells.filter((i) => !state[i].crossed.includes(d))

            const restored = reduce(
                reduce(state, cross(clean, d)),
                cross(clean, d, false),
            )

            expect(restored).toEqual(state)
        }),
        RUNS,
    )
})

test.each([
    ["one cell", [2], null, "digit"],
    ["two empty cells in a box", [10, 11], null, "pair"],
    ["two empty cells and some filled ones", [9, 10, 11, 12, 13], null, "pair"],
    ["two empty cells in different boxes", [2, 3], null, "note"],
    ["three empty cells", [15, 16, 17], null, "note"],
    ["one empty cell and a filled one", [1, 2], null, "note"],
    ["only filled cells", [0, 1], null, "note"],
    ["three cells where the digit fits in two", [15, 16, 17], 7, "pair"],
    ["three cells where the digit fits in all", [15, 16, 17], 4, "note"],
    ["two cells where the digit fits in one", [15, 16], 7, "note"],
])("the default mode for %s", (_, cells, d, expected) => {
    expect(defaultMode(parse(PUZZLE), cells, d)).toBe(expected)
})

test("a crossed out cell does not count toward a pair", () => {
    expect(defaultMode(play(cross([16], 4)), [15, 16, 17], 4)).toBe("pair")
})

test("starting over returns to the original puzzle", async () => {
    await assert(
        property(anyPuzzle, anyActions, (puzzle, actions) => {
            const state = actions.reduce(reduce, parse(puzzle))

            expect(reduce(state, { type: "restart" })).toEqual(parse(puzzle))
        }),
        RUNS,
    )
})

test("undoing everything returns to the start and redoing returns to the end", async () => {
    await assert(
        property(anyPuzzle, anyActions, (puzzle, actions) => {
            const begin = start(parse(puzzle))
            const end = actions.reduce((h, action) => apply(h, action), begin)
            const repeat = (step: (h: History) => History, from: History): History =>
                end.past.reduce(step, from)

            const undone = repeat(undo, end)

            expect(undone.present).toEqual(begin.present)
            expect(repeat(redo, undone)).toEqual(end)
        }),
        RUNS,
    )
})

test("crossing out a digit that is already crossed out adds no undo step", () => {
    const before = apply(start(parse(PUZZLE)), cross([2], 4), cross([2], 1))

    expect(apply(before, cross([2], 4))).toBe(before)
})

test("a new action after an undo discards the redo steps", () => {
    const undone = undo(apply(start(parse(PUZZLE)), digit([2], 4)))

    expect(apply(undone, digit([2], 1)).future).toEqual([])
})

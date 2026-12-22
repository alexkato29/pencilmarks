import { expect, type Locator, type Page, test } from "@playwright/test"

const PUZZLE =
    "530070000600195000098000060800060003400803001700020006060000280000419005000080079"
const SOLUTION =
    "534678912672195348198342567859761423426853791713924856961537284287419635345286179"
const RED = "#D7263D"
const VIEW_SIZE = 912
const VIEW_MARGIN = 6

type Spot = [row: number, col: number]
type Modifier = "Shift" | "Meta"

function cell(page: Page, [row, col]: Spot): Locator {
    return page.locator("#board > g").nth(row * 9 + col)
}

async function moveTo(page: Page, [row, col]: Spot, offset = 0): Promise<void> {
    const box = await page.locator("#board").boundingBox()
    if (!box) throw new Error("the board is not on the page")
    const at = (k: number): number =>
        ((k * 100 + 50 + VIEW_MARGIN) / VIEW_SIZE) * box.width + offset
    await page.mouse.move(box.x + at(col), box.y + at(row))
}

async function drag(page: Page, from: Spot, to: Spot): Promise<void> {
    await moveTo(page, from)
    await page.mouse.down()
    await moveTo(page, to)
    await page.mouse.up()
}

async function click(page: Page, spot: Spot, modifier?: Modifier): Promise<void> {
    if (modifier) await page.keyboard.down(modifier)
    await moveTo(page, spot)
    await page.mouse.down()
    await moveTo(page, spot, 2)
    await page.mouse.up()
    if (modifier) await page.keyboard.up(modifier)
}

async function clickOffBoard(page: Page): Promise<void> {
    await page.mouse.click(20, 850)
}

async function openAlmostSolved(page: Page, blanks: Spot[]): Promise<void> {
    const digits = [...SOLUTION]
    for (const [row, col] of blanks) digits[row * 9 + col] = "0"
    await page.goto(`/?puzzle=${digits.join("")}`)
}

async function place(page: Page, spot: Spot): Promise<void> {
    await click(page, spot)
    await page.keyboard.press(answer(spot))
}

function hostileBoard(field: "value" | "fill"): object[] {
    const markup = '<image href="x" onerror="document.title=1"/><img src=x>'
    return [...PUZZLE].map((ch) => ({
        given: ch !== "0",
        value: Number(ch),
        notes: {},
        crossed: [],
        fill: null,
        ...(ch === "0" ? { [field]: markup } : {}),
    }))
}

function answer([row, col]: Spot): string {
    return SOLUTION[row * 9 + col]
}

function fillButton(page: Page): Locator {
    return page.getByRole("button", { name: "Fill in candidates" })
}

async function expectSelected(page: Page, spots: Spot[]): Promise<void> {
    const read = (): Promise<string[]> =>
        page.locator(".sel").evaluateAll((rects) =>
            rects.map((rect) => {
                const at = (name: string): number =>
                    Math.floor(Number(rect.getAttribute(name)) / 100)
                return `${at("y")},${at("x")}`
            }),
        )
    await expect.poll(read).toEqual(spots.map(String))
}

async function expectHighlight(page: Page, digit: number | null): Promise<void> {
    const pressed = page.locator("#pad [aria-pressed=true]")
    await expect(pressed).toHaveText(digit === null ? [] : [String(digit)])
}

async function expectMode(page: Page, mode: string): Promise<void> {
    const pressed = page.locator("[data-mode][aria-pressed=true]")
    await expect(pressed).toHaveAttribute("data-mode", mode)
}

async function expectCrossed(page: Page, spot: Spot, digits: string[]): Promise<void> {
    await expect(cell(page, spot).locator(".crossed")).toHaveText(digits)
}

test.beforeEach(async ({ page }) => {
    await page.route("**/fonts.googleapis.com/**", (route) => route.abort())
    await page.goto("/")
})

test("a puzzle in the address replaces the built-in one", async ({ page }) => {
    await page.goto(`/?puzzle=${"0".repeat(80)}7`)

    await expect(page.locator(".given")).toHaveText(["7"])
    await expect(cell(page, [8, 8]).locator(".given")).toHaveText("7")
})

test("a malformed puzzle in the address falls back to the built-in one", async ({
    page,
}) => {
    await page.goto("/?puzzle=12x")

    await expect(page.locator(".given")).toHaveCount(30)
})

test("refreshing the page keeps the board", async ({ page }) => {
    await click(page, [4, 4])
    await page.keyboard.press("5")
    await drag(page, [1, 1], [1, 2])
    await page.keyboard.press("7")
    await click(page, [0, 2])
    await page.keyboard.press("Shift+Digit4")
    await page.keyboard.press("Shift+Digit4")

    await page.reload()

    await expect(cell(page, [4, 4]).locator(".value")).toHaveText("5")
    await expect(page.locator(".pair")).toHaveText(["7", "7"])
    await expectCrossed(page, [0, 2], ["4"])
})

for (const [name, saved] of [
    ["text that is not a board", "<<<"],
    ["a board of the wrong size", "[]"],
    ["markup in place of a digit", JSON.stringify(hostileBoard("value"))],
    ["markup in place of a color", JSON.stringify(hostileBoard("fill"))],
] as const) {
    test(`a saved board with ${name} is ignored`, async ({ page }) => {
        await page.evaluate(
            ([key, value]) => localStorage.setItem(key, value),
            [PUZZLE, saved],
        )

        await page.reload()

        await expect(page.locator(".given")).toHaveCount(30)
        await expect(page.locator("#status")).toHaveText("51 cells left")
        await expect(page.locator("#board img")).toHaveCount(0)
    })
}

test("each puzzle keeps its own progress", async ({ page }) => {
    const value = cell(page, [4, 4]).locator(".value")
    await click(page, [4, 4])
    await page.keyboard.press("5")

    await page.goto(`/?puzzle=${"0".repeat(81)}`)
    await expect(value).toHaveCount(0)

    await page.goto("/")
    await expect(value).toHaveText("5")
})

test("Start over clears the board and can be undone", async ({ page }) => {
    const value = cell(page, [4, 4]).locator(".value")
    await click(page, [4, 4])
    await page.keyboard.press("5")

    await page.getByRole("button", { name: "Start over" }).click()
    await expect(value).toHaveCount(0)

    await page.keyboard.press("u")
    await expect(value).toHaveText("5")
})

test("refreshing a solved puzzle does not announce the win again", async ({ page }) => {
    await openAlmostSolved(page, [[8, 8]])
    await place(page, [8, 8])
    await expect(page.locator("#won")).toBeVisible()

    await page.reload()

    await expect(page.locator("#status")).toHaveText("Solved!")
    await expect(page.locator("#won")).toBeHidden()
})

test("clicking a cell selects it", async ({ page }) => {
    await click(page, [5, 5])

    await expectSelected(page, [[5, 5]])
})

test("dragging selects every cell including the first", async ({ page }) => {
    await drag(page, [0, 0], [0, 3])

    await expectSelected(page, [
        [0, 0],
        [0, 1],
        [0, 2],
        [0, 3],
    ])
})

test("one fast jump of the mouse selects the cells it passed over", async ({
    page,
}) => {
    await drag(page, [0, 4], [8, 4])

    await expect(page.locator(".sel")).toHaveCount(9)
})

test("clicking a selected cell unselects only that cell", async ({ page }) => {
    await drag(page, [0, 0], [0, 3])

    await click(page, [0, 1])

    await expectSelected(page, [
        [0, 0],
        [0, 2],
        [0, 3],
    ])
})

test("clicking an unselected cell replaces the selection", async ({ page }) => {
    await drag(page, [0, 0], [0, 3])

    await click(page, [4, 4])

    await expectSelected(page, [[4, 4]])
})

for (const modifier of ["Shift", "Meta"] as const) {
    test(`${modifier} click adds a cell to the selection`, async ({ page }) => {
        await drag(page, [0, 0], [0, 1])

        await click(page, [4, 4], modifier)

        await expectSelected(page, [
            [0, 0],
            [0, 1],
            [4, 4],
        ])
    })
}

test("clicking off the board clears the selection and highlight", async ({ page }) => {
    await click(page, [4, 0])

    await clickOffBoard(page)

    await expectSelected(page, [])
    await expectHighlight(page, null)
})

test("arrow keys move the selection and wrap at the edge", async ({ page }) => {
    await click(page, [0, 8])

    await page.keyboard.press("ArrowRight")
    await page.keyboard.press("ArrowUp")

    await expectSelected(page, [[8, 0]])
})

test("clicking a filled cell highlights its digit", async ({ page }) => {
    await click(page, [4, 0])

    await expectHighlight(page, 4)
    await expect(cell(page, [7, 3]).locator(".hit")).toHaveCount(1)
})

test("a highlight shades exactly the cells that cannot hold the digit", async ({
    page,
}) => {
    const fours = [...PUZZLE].flatMap((ch, i) => (ch === "4" ? [i] : []))
    const sharesUnit = (i: number, j: number): boolean =>
        Math.floor(i / 9) === Math.floor(j / 9) ||
        i % 9 === j % 9 ||
        (Math.floor(i / 27) === Math.floor(j / 27) &&
            Math.floor((i % 9) / 3) === Math.floor((j % 9) / 3))
    const expected = [...PUZZLE].map(
        (ch, i) =>
            ch !== "4" && (ch !== "0" || fours.some((four) => sharesUnit(i, four))),
    )

    await click(page, [4, 0])

    const shaded = page
        .locator("#board > g")
        .evaluateAll((cells) => cells.map((c) => c.querySelector(".shut") !== null))
    expect(await shaded).toEqual(expected)
})

test("selecting an empty cell keeps the highlight", async ({ page }) => {
    await click(page, [4, 0])

    await click(page, [0, 2])

    await expectHighlight(page, 4)
})

test("dragging over filled cells keeps the highlight", async ({ page }) => {
    await click(page, [5, 4])

    await drag(page, [8, 0], [8, 4])

    await expectHighlight(page, 2)
})

test("a drag that starts on a filled cell keeps the highlight", async ({ page }) => {
    await click(page, [5, 4])

    await drag(page, [6, 1], [6, 4])

    await expectHighlight(page, 2)
})

test("placing a digit highlights that digit", async ({ page }) => {
    await click(page, [4, 0])
    await click(page, [4, 4])

    await page.keyboard.press("5")

    await expect(cell(page, [4, 4]).locator(".value")).toHaveText("5")
    await expectHighlight(page, 5)
})

test("a digit pressed on a filled cell highlights without overwriting", async ({
    page,
}) => {
    await click(page, [4, 4])
    await page.keyboard.press("5")

    await page.locator('[data-digit="7"]').click()

    await expect(cell(page, [4, 4]).locator(".value")).toHaveText("5")
    await expectHighlight(page, 7)
})

test("U undoes and R redoes", async ({ page }) => {
    const value = cell(page, [4, 4]).locator(".value")
    await click(page, [4, 4])
    await page.keyboard.press("5")

    await page.keyboard.press("u")
    await expect(value).toHaveCount(0)

    await page.keyboard.press("r")
    await expect(value).toHaveText("5")
})

test("Cmd+Z undoes and Shift+Cmd+Z redoes", async ({ page }) => {
    const value = cell(page, [4, 4]).locator(".value")
    await click(page, [4, 4])
    await page.keyboard.press("5")

    await page.keyboard.press("Meta+z")
    await expect(value).toHaveCount(0)

    await page.keyboard.press("Shift+Meta+z")
    await expect(value).toHaveText("5")
})

test("Escape clears the selection and highlight", async ({ page }) => {
    await click(page, [4, 0])

    await page.keyboard.press("Escape")

    await expectSelected(page, [])
    await expectHighlight(page, null)
})

test("the Erase button clears the notes of the selected cells", async ({ page }) => {
    await drag(page, [1, 1], [1, 2])
    await page.keyboard.press("Shift+Digit7")
    await expect(page.locator(".note")).toHaveText(["7", "7"])

    await page.getByRole("button", { name: "Erase" }).click()

    await expect(page.locator(".note")).toHaveCount(0)
})

test("Delete erases a placed digit", async ({ page }) => {
    await click(page, [4, 4])
    await page.keyboard.press("5")

    await page.keyboard.press("Delete")

    await expect(cell(page, [4, 4]).locator(".value")).toHaveCount(0)
})

test("a digit that fits two of three cells is marked as a pair", async ({ page }) => {
    await click(page, [0, 4])
    await drag(page, [1, 6], [1, 8])

    await page.keyboard.press("7")

    await expect(page.locator(".pair")).toHaveText(["7", "7"])
    await expect(page.locator(".pair-outline")).toHaveCount(2)
    await expectSelected(page, [])
})

test("a pair is outlined only while its digit is highlighted", async ({ page }) => {
    await drag(page, [1, 1], [1, 2])
    await page.keyboard.press("7")
    await expect(page.locator(".pair-outline")).toHaveCount(0)

    await page.keyboard.press("7")

    await expect(page.locator(".pair-outline")).toHaveCount(2)
})

test("Shift with a digit writes a note in a single cell", async ({ page }) => {
    await click(page, [0, 2])

    await page.keyboard.press("Shift+Digit4")

    await expect(cell(page, [0, 2]).locator(".note")).toHaveText(["4"])
})

test("can't be applies to one drag and then turns off", async ({ page }) => {
    await click(page, [0, 4])
    await page.keyboard.press("d")
    await expectMode(page, "cross")

    await drag(page, [1, 6], [1, 8])

    await expectCrossed(page, [1, 6], ["7"])
    await expectCrossed(page, [1, 7], [])
    await expectCrossed(page, [1, 8], ["7"])
    await expectMode(page, "digit")
    await expectHighlight(page, 7)
})

test("one undo reverts a whole can't be drag", async ({ page }) => {
    await click(page, [0, 4])
    await page.keyboard.press("d")
    await drag(page, [1, 6], [1, 8])

    await page.keyboard.press("u")

    await expect(page.locator(".crossed")).toHaveCount(0)
})

test("can't be applies at once to cells already selected", async ({ page }) => {
    await click(page, [4, 0])
    await drag(page, [0, 6], [0, 8])

    await page.getByRole("button", { name: "Can't be 4" }).click()

    await expect(page.locator(".crossed")).toHaveText(["4", "4", "4"])
    await expectSelected(page, [])
    await expectMode(page, "digit")
})

test("can't be with nothing highlighted waits for a digit", async ({ page }) => {
    await drag(page, [8, 0], [8, 2])
    await page.keyboard.press("d")

    await page.keyboard.press("2")

    await expect(page.locator(".crossed")).toHaveText(["2", "2", "2"])
    await expectMode(page, "digit")
})

test("pressing D twice leaves can't be mode", async ({ page }) => {
    await click(page, [4, 0])
    await page.keyboard.press("d")

    await page.keyboard.press("d")

    await expectMode(page, "digit")
})

test("a picked note mode lasts for one selection", async ({ page }) => {
    await click(page, [0, 2])
    await page.keyboard.press("x")
    await expectMode(page, "note")

    await click(page, [0, 3])

    await expectMode(page, "digit")
})

test("color mode stays on across selections", async ({ page }) => {
    await page.keyboard.press("v")

    await click(page, [0, 2])
    await page.keyboard.press("2")
    await click(page, [0, 3])

    await expectMode(page, "color")
    await expect(cell(page, [0, 2]).locator("rect[fill-opacity]")).toHaveCount(1)
})

test("a pen button colors the selected cells in color mode", async ({ page }) => {
    const fill = cell(page, [0, 2]).locator("rect[fill-opacity]")
    await page.keyboard.press("v")
    await click(page, [0, 2])

    await page.getByRole("button", { name: "Red", exact: true }).click()

    await expect(fill).toHaveAttribute("fill", RED)
})

test("a pen button sets the color of the next note", async ({ page }) => {
    await page.getByRole("button", { name: "Red", exact: true }).click()
    await click(page, [0, 2])

    await page.keyboard.press("Shift+Digit4")

    await expect(cell(page, [0, 2]).locator(".note")).toHaveAttribute("fill", RED)
})

test("a narrow window stacks the controls under the board without overflow", async ({
    page,
}) => {
    await page.setViewportSize({ width: 390, height: 844 })

    const board = await page.locator("#board").boundingBox()
    const controls = await page.locator("aside").boundingBox()
    if (!board || !controls) throw new Error("the board or controls are missing")

    expect(controls.y).toBeGreaterThanOrEqual(board.y + board.height)
    expect(board.x + board.width).toBeLessThanOrEqual(390)
    expect(controls.x + controls.width).toBeLessThanOrEqual(390)
})

test("clashing digits are marked and counted", async ({ page }) => {
    await click(page, [0, 2])

    await page.keyboard.press("5")

    await expect(page.locator(".clash")).toHaveText(["5", "5"])
    await expect(page.locator("#status")).toHaveText("2 cells clash")
})

test("fill in candidates completes a cell that has only a pair mark", async ({
    page,
}) => {
    await drag(page, [1, 1], [1, 2])
    await page.keyboard.press("7")

    await fillButton(page).click()

    await expect(cell(page, [1, 1]).locator(".note")).toHaveText(["2", "4", "7"])
    await expect(cell(page, [1, 1]).locator(".pair")).toHaveText(["7"])
})

test("solving the puzzle announces the win and turns the board green", async ({
    page,
}) => {
    const won = page.getByRole("dialog", { name: "You solved it!" })
    await openAlmostSolved(page, [
        [0, 0],
        [8, 8],
    ])
    await place(page, [0, 0])
    await expect(won).toBeHidden()

    await place(page, [8, 8])

    await expect(won).toBeVisible()
    await page.getByRole("button", { name: "See the finished grid" }).click()
    await expect(page.locator("#board .done")).toHaveCount(81)
})

test("the whole built-in puzzle can be played to a win", async ({ page }) => {
    for (const [i, ch] of [...PUZZLE].entries()) {
        const spot: Spot = [Math.floor(i / 9), i % 9]
        if (ch !== "0" || (await cell(page, spot).locator(".value").count())) continue
        await place(page, spot)
    }

    await expect(page.locator("#won")).toBeVisible()
})

test("singles in the box land one after another after a digit is placed", async ({
    page,
}) => {
    await openAlmostSolved(page, [
        [0, 0],
        [0, 1],
        [1, 1],
        [2, 2],
        [8, 8],
    ])

    await place(page, [0, 0])

    const digits = page.locator(".landing")
    await expect(digits).toHaveText(["3", "7", "8"])
    const delays = await digits.evaluateAll((texts) =>
        texts.map((text) => Number.parseFloat(getComputedStyle(text).animationDelay)),
    )
    expect(delays).toEqual(delays.toSorted((a, b) => a - b))
    expect(new Set(delays).size).toBe(3)
    await expect(cell(page, [8, 8]).locator(".value")).toHaveCount(0)
})

test("a landing digit is hidden until its turn and then stays", async ({ page }) => {
    await openAlmostSolved(page, [
        [0, 0],
        [0, 1],
        [8, 8],
    ])
    const landing = cell(page, [0, 1]).locator(".value")
    const opacity = (): Promise<string> =>
        landing.evaluate((text) => getComputedStyle(text).opacity)

    await place(page, [0, 0])

    expect(await opacity()).toBe("0")
    await expect.poll(opacity).toBe("1")
})

test("one undo takes back a digit and the singles that followed", async ({ page }) => {
    await openAlmostSolved(page, [
        [0, 0],
        [0, 1],
        [8, 8],
    ])
    await place(page, [0, 0])
    await expect(page.locator("#status")).toHaveText("1 cells left")

    await page.keyboard.press("u")

    await expect(page.locator("#status")).toHaveText("3 cells left")
})

test("the win waits for the last single to land", async ({ page }) => {
    await openAlmostSolved(page, [
        [0, 0],
        [0, 1],
    ])

    await place(page, [0, 0])

    await expect(page.locator(".landing")).toHaveCount(1)
    await expect(page.locator("#won")).toBeHidden({ timeout: 1 })
    await expect(page.locator("#won")).toBeVisible()
})

test("releasing the mouse outside the window ends the drag", async ({ page }) => {
    await moveTo(page, [0, 0])
    await page.mouse.down()
    await moveTo(page, [0, 1])
    await page.evaluate(() => {
        addEventListener("pointerup", (e) => e.stopImmediatePropagation(), {
            capture: true,
            once: true,
        })
    })
    await page.mouse.up()

    await moveTo(page, [0, 4])

    await expectSelected(page, [
        [0, 0],
        [0, 1],
    ])
})

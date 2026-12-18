import { defineConfig } from "@playwright/test"

const URL = "http://localhost:5174"

export default defineConfig({
    testDir: "tests/browser",
    testMatch: "*.ts",
    fullyParallel: true,
    use: {
        baseURL: URL,
        browserName: "webkit",
        viewport: { width: 1300, height: 900 },
    },
    webServer: { command: "npm run dev", url: URL, reuseExistingServer: true },
})

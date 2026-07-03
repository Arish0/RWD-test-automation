import { expect, type Locator, type Page } from '@playwright/test';

export class BasePage {
  constructor(protected readonly page: Page) {}

  async goto(path: string): Promise<void> {
    let lastError: any = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await this.page.goto(path);
        return;
      } catch (err: any) {
        lastError = err;
        console.log(`[BasePage] Navigation to ${path} failed (attempt ${attempt}/3): ${err?.message || err}. Retrying in 3s...`);
        await this.page.waitForTimeout(3000);
      }
    }
    throw lastError;
  }

  async click(locator: string | Locator): Promise<void> {
    await this.resolve(locator).click();
  }

  async fill(locator: string | Locator, value: string): Promise<void> {
    await this.resolve(locator).fill(value);
  }

  async expectVisible(locator: string | Locator): Promise<void> {
    await expect(this.resolve(locator)).toBeVisible();
  }

  protected resolve(locator: string | Locator): Locator {
    return typeof locator === 'string' ? this.page.locator(locator) : locator;
  }
}


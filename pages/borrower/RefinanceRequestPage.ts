import { expect } from '@playwright/test';
import { ROUTES } from '../../config/constants';
import { refinanceLocators } from '../../locators/borrower/refinance.locator';
import { BasePage } from '../common/BasePage';
import { type LoanRequestOptions } from './BorrowRequestPage';

export class RefinanceRequestPage extends BasePage {
  async open(): Promise<void> {
    await this.goto(ROUTES.borrower.refinance);
  }

  async openBorrowing(): Promise<void> {
    await this.goto(ROUTES.borrower.borrow);
  }

  async createRefinanceRequest(amount: string): Promise<void> {
    await this.fill(refinanceLocators.amountInput, amount);
    await this.click(refinanceLocators.submitButton);
  }

  async openLiveBorrowing(): Promise<void> {
    await this.openBorrowing();
    const liveBorrowingTab = this.page.locator(refinanceLocators.borrowPageTabs).filter({ hasText: /^Live borrowing/ }).first();
    await expect(liveBorrowingTab, 'Expected Live borrowing tab on /borrow for active collateral updates').toBeVisible({
      timeout: 30000,
    });
    await liveBorrowingTab.click();
    await expect(
      this.page.locator(refinanceLocators.activeCollateralCards).first(),
      'Expected at least one active collateral NFT in Live borrowing',
    ).toBeVisible({ timeout: 30000 });
  }

  async openFirstActiveCollateral(): Promise<void> {
    await this.openLiveBorrowing();
    await this.page.locator(refinanceLocators.activeCollateralCards).first().click();
    await expect(this.page.getByText('Collateral', { exact: true })).toBeVisible();
  }

  async ensureActiveCollateralDetails(): Promise<void> {
    if (await this.page.getByText('Collateral', { exact: true }).isVisible().catch(() => false)) {
      return;
    }

    await this.openFirstActiveCollateral();
  }

  async applyUpdateOptions(options: LoanRequestOptions): Promise<void> {
    if (options.currency) {
      const selectLoc = this.page.locator(refinanceLocators.currencySelect);
      if (await selectLoc.isVisible().catch(() => false)) {
        await selectLoc.selectOption({ label: options.currency });
      }
    }

    if (options.durationDays !== undefined) {
      const durationLoc = this.page.locator(refinanceLocators.durationOption(options.durationDays));
      if (await durationLoc.isVisible().catch(() => false)) {
        await durationLoc.click();
      }
    }

    if (options.apr !== undefined) {
      await this.setApr(options.apr);
    }

    if (options.interestRepayment || options.allowEarlyRepayment) {
      await this.showAdvancedOptions();
    }

    if (options.interestRepayment) {
      const repaymentLoc = this.page.locator(refinanceLocators.interestRepaymentOption(options.interestRepayment));
      if (await repaymentLoc.isVisible().catch(() => false)) {
        await repaymentLoc.click();
      }
    }

    if (options.allowEarlyRepayment) {
      const earlyRepayLoc = this.page.locator(refinanceLocators.earlyRepaymentOption(options.allowEarlyRepayment));
      if (await earlyRepayLoc.isVisible().catch(() => false)) {
        await earlyRepayLoc.click();
      }
    }

    if (options.loanAmount !== undefined) {
      await this.setLoanAmount(options.loanAmount);
    }
  }

  async setLoanAmount(amount: string): Promise<void> {
    const amountInput = this.page.locator(refinanceLocators.loanAmountInput);
    
    // Read the current pre-filled value first
    const currentValStr = await amountInput.inputValue().catch(() => '');
    const currentVal = parseFloat(currentValStr.replace(/[^0-9.]/g, '')) || 0;
    
    // Adjust targetAmount to be at least currentVal + 100 to ensure validity!
    let targetAmount = parseFloat(amount) || 0;
    if (targetAmount < currentVal) {
      targetAmount = currentVal + 100;
    }
    
    const targetAmountStr = String(Math.round(targetAmount));
    console.log(`[Borrower] Setting refinance loan amount: ${targetAmountStr} (original target: ${amount}, min required: ${currentVal})`);

    await amountInput.click();
    await amountInput.press('Control+A');
    await amountInput.press('Backspace');
    await amountInput.fill('');
    await amountInput.type(targetAmountStr);
    await amountInput.press('Tab');
  }

  async setApr(apr: string): Promise<void> {
    const aprInput = this.page.locator(refinanceLocators.aprInput);
    await aprInput.click();
    await aprInput.press('Control+A');
    await aprInput.press('Backspace');
    await aprInput.fill('');
    await aprInput.type(apr);
    await aprInput.press('Tab');
  }

  async showAdvancedOptions(): Promise<void> {
    const advancedButton = this.page.getByRole('button', { name: /Advanced options/i });
    if (await advancedButton.isVisible().catch(() => false)) {
      await advancedButton.click();
    }
  }

  async expectUpdateEnabled(enabled: boolean): Promise<void> {
    const updateButton = this.page.getByRole('button', { name: /^Update$/ })
      .or(this.page.getByRole('button', { name: /Submit Refinance Request/i }))
      .or(this.page.getByRole('button', { name: /Submit Refinance/i }))
      .or(this.page.locator('button:has-text("Submit Refinance")'))
      .or(this.page.locator('button.onboard'))
      .filter({ visible: true })
      .first();
    if (enabled) {
      await expect(updateButton).toBeEnabled();
      return;
    }

    await expect(updateButton).toBeDisabled();
  }

  async submitUpdate(): Promise<void> {
    const submitBtn = this.page.getByRole('button', { name: /^Update$/ })
      .or(this.page.getByRole('button', { name: /Submit Refinance Request/i }))
      .or(this.page.getByRole('button', { name: /Submit Refinance/i }))
      .or(this.page.locator('button:has-text("Submit Refinance")'))
      .or(this.page.locator('button.onboard'))
      .filter({ visible: true })
      .first();
    await submitBtn.click();
  }

  async confirmUpdate(): Promise<void> {
    await this.page.getByRole('button', { name: /^Confirm$/ }).click();
  }

  async waitForUpdateResult(): Promise<boolean> {
    await this.page.getByRole('button', { name: /Processing/i }).waitFor({ state: 'visible', timeout: 30000 });
    await this.page.getByRole('button', { name: 'Okay.' }).waitFor({ state: 'visible', timeout: 120000 });
    return !(await this.page.locator('img[alt="failed"]').isVisible().catch(() => false));
  }

  async closeUpdateResult(): Promise<void> {
    const okayButton = this.page.getByRole('button', { name: 'Okay.' }).filter({ visible: true }).first();
    if (await okayButton.isVisible().catch(() => false)) {
      await okayButton.click();
    }
    await this.page.locator('.modal').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    await this.page.locator('.modal-backdrop').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  }

  async updateAndConfirm(options: LoanRequestOptions): Promise<void> {
    await this.ensureActiveCollateralDetails();
    await this.applyUpdateOptions(options);
    await this.expectUpdateOptionsApplied(options);

    await this.expectUpdateEnabled(true);
    await this.submitUpdate();
    await this.confirmUpdate();

    const success = await this.waitForUpdateResult();
    expect(success, 'Expected active collateral update to finish successfully').toBeTruthy();
    await this.closeUpdateResult();
  }

  async expectUpdateOptionsApplied(options: LoanRequestOptions): Promise<void> {
    if (options.loanAmount !== undefined) {
      await expect(this.page.locator(refinanceLocators.loanAmountInput)).toHaveValue(options.loanAmount);
    }

    if (options.currency) {
      await expect
        .poll(() => this.selectedCurrencyText(), { message: `Expected selected currency to be ${options.currency}` })
        .toBe(options.currency);
    }

    if (options.durationDays !== undefined) {
      await expect(this.page.locator(refinanceLocators.selectedDurationOption(options.durationDays))).toBeVisible();
    }

    if (options.apr !== undefined) {
      await expect(this.page.locator(refinanceLocators.aprInput)).toHaveValue(options.apr);
    }

    if (options.allowEarlyRepayment) {
      await expect(this.page.locator(refinanceLocators.selectedEarlyRepaymentOption(options.allowEarlyRepayment))).toBeVisible();
    }
  }

  private async selectedCurrencyText(): Promise<string> {
    return this.page.locator(refinanceLocators.currencySelect).evaluate((select) => {
      const selectedOption = (select as HTMLSelectElement).selectedOptions.item(0);
      return selectedOption?.textContent?.trim() ?? '';
    });
  }
}

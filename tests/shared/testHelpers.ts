import { expect, Page, Browser, BrowserContext } from '@playwright/test';
import { LoginPage } from '../../pages/common/LoginPage';
import { BorrowerDetailPage } from '../../pages/borrower/BorrowerDetailPage';
import { LenderDetailPage } from '../../pages/lender/LenderDetailPage';
import { LendingPage } from '../../pages/lender/LendingPage';
import { BorrowRequestPage, LoanRequestOptions } from '../../pages/borrower/BorrowRequestPage';
import { RefinanceRequestPage } from '../../pages/borrower/RefinanceRequestPage';
import { WalletPage } from '../../pages/common/WalletPage';

export function normalizeNftId(value?: string): string {
  const raw = String(value || '').trim();
  if (!raw) return '';

  return raw
    .replace(/^https?:\/\/[^/]+\/nft-detail\//i, '')
    .replace(/^\/nft-detail\//i, '')
    .replace(/^nft-detail\//i, '')
    .replace(/\?.*$/, '')
    .replace(/^\/+|\/+$/g, '');
}

export async function dismissResultOrBackdrop(page: Page): Promise<void> {
  const okayButton = page.getByRole('button', { name: 'Okay.' }).filter({ visible: true }).first();
  if (await okayButton.isVisible().catch(() => false)) {
    await okayButton.click().catch(() => {});
  }
  await page.locator('.modal').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  await page.locator('.modal-backdrop').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
}

export async function ensureBorrowerLoggedIn(page: Page, email: string, pass: string): Promise<void> {
  const profileButton = page.locator('.profile-btn, .avatar, button:has-text("Brook"), button:has-text("Hari")').first();
  const isLoggedIn = await profileButton.waitFor({ state: 'visible', timeout: 5000 })
    .then(() => true)
    .catch(() => false);

  if (isLoggedIn) {
    console.log(`[LOGIN] Profile button visible. Borrower is already logged in.`);
    return;
  }

  const loginPageObj = new LoginPage(page);
  await loginPageObj.open();

  await page.waitForTimeout(3000);
  const url = page.url();
  if (url.includes('/dashboard') || url.includes('/my-wallet') || url.includes('/lend')) {
    console.log(`[LOGIN] Navigating to login page redirected us to ${url} (already logged in).`);
    return;
  }

  await loginPageObj.login(email, pass);
  await page.waitForURL(/\/(dashboard|my-wallet|lend)/, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(3000);
}

export async function ensureLenderLoggedIn(page: Page, email: string, pass: string): Promise<void> {
  const profileButton = page.locator('.profile-btn, .avatar, button:has-text("Brook"), button:has-text("Hari")').first();
  const isLoggedIn = await profileButton.waitFor({ state: 'visible', timeout: 5000 })
    .then(() => true)
    .catch(() => false);

  if (isLoggedIn) {
    console.log(`[LOGIN] Profile button visible. Lender is already logged in.`);
    return;
  }

  const loginPageObj = new LoginPage(page);
  await loginPageObj.open();

  await page.waitForTimeout(3000);
  const url = page.url();
  if (url.includes('/dashboard') || url.includes('/my-wallet') || url.includes('/lend')) {
    console.log(`[LOGIN] Navigating to login page redirected us to ${url} (already logged in).`);
    return;
  }

  await loginPageObj.login(email, pass);
  await page.waitForURL(/\/(dashboard|my-wallet|lend)/, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(3000);
}

export async function readNftNameFromDetail(page: Page, nftId: string): Promise<string> {
  const title = page.locator('h1').filter({ hasText: /\S/ }).first();
  const isTitleVisible = await title.waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false);
  if (isTitleVisible) {
    const value = (await title.innerText()).replace(/\s+/g, ' ').trim();
    if (value) return value.replace(/\.+$/, '');
  }

  const tokenId = nftId.split('/').pop() || nftId;
  return tokenId;
}

export async function openDirectNftLoanForm(
  page: Page,
  borrowRequestPage: BorrowRequestPage,
  nftId: string,
  borrowerEmail?: string,
  borrowerPassword?: string,
): Promise<string> {
  const detailUrl = `https://stagingmarket.realworld.fi/nft-detail/${nftId}`;
  console.log(`[DIRECT NFT] Opening NFT detail page: ${detailUrl}`);
  await page.goto(detailUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});

  if (borrowerEmail && borrowerPassword) {
    await ensureBorrowerLoggedIn(page, borrowerEmail, borrowerPassword);
    if (!page.url().includes(`/nft-detail/${nftId}`)) {
      await page.goto(detailUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    }
  }

  const walletAddress = page.locator('[data-testid="wallet-address"]').first();
  const isConnected = await walletAddress.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false);
  if (!isConnected) {
    const connectBtn = page.locator('[data-testid="connect-wallet"]')
      .or(page.getByRole('button', { name: /Connect wallet/i }))
      .filter({ visible: true })
      .first();
    if (await connectBtn.isVisible().catch(() => false)) {
      await connectBtn.click();
      await walletAddress.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    }
  }

  const assetName = await readNftNameFromDetail(page, nftId);
  return assetName;
}

export async function submitConfiguredLoanRequest(
  page: Page,
  borrowRequestPage: BorrowRequestPage,
  options: LoanRequestOptions,
): Promise<boolean> {
  await borrowRequestPage.applyLoanRequestOptions(options);
  await borrowRequestPage.submitDefaultLoanRequest();
  await borrowRequestPage.confirmLoanRequest();
  const success = await borrowRequestPage.waitForLoanRequestResult();
  
  let exists = false;
  if (!success) {
    const errorText = page.locator('.modal-body')
      .or(page.locator('.modal'))
      .or(page.locator('div[role="alert"]'))
      .or(page.locator('.toast-message'))
      .or(page.locator('.toast-container'))
      .or(page.locator('.hot-toast-message'))
      .filter({ visible: true })
      .first();
    const textContent = (await errorText.textContent().catch(() => '')) || '';
    const pageText = (await page.textContent('body').catch(() => '')) || '';
    if (
      textContent.toLowerCase().includes('already exists') ||
      textContent.toLowerCase().includes('loan already exists') ||
      pageText.toLowerCase().includes('loan already exists')
    ) {
      console.log('[BorrowerRequest] Detected: Loan already exists in backend/page. Treating request as successful.');
      exists = true;
    }
  }

  await borrowRequestPage.closeLoanRequestedSuccess();
  return success || exists;
}

export async function createDirectLoanRequestWithRetry(
  page: Page,
  borrowRequestPage: BorrowRequestPage,
  nftId: string,
  phaseNum: number,
  options: LoanRequestOptions,
  borrowerEmail?: string,
  borrowerPassword?: string,
): Promise<string> {
  let lastError = '';

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      console.log(`[DIRECT NFT] Phase ${phaseNum}: loan request attempt ${attempt}/4 for ${nftId}`);
      const assetName = await openDirectNftLoanForm(page, borrowRequestPage, nftId, borrowerEmail, borrowerPassword);
      const success = await submitConfiguredLoanRequest(page, borrowRequestPage, options);

      if (success) {
        console.log(`[DIRECT NFT] Phase ${phaseNum}: loan request created successfully.`);
        return assetName;
      }
      lastError = 'Application returned a failed loan request result.';
    } catch (err: any) {
      lastError = err?.message || String(err);
    }

    await dismissResultOrBackdrop(page);
    if (attempt < 4) {
      await page.waitForTimeout(1000);
    }
  }

  throw new Error(`[DIRECT NFT] Phase ${phaseNum}: loan request failed after 4 attempts. Last error: ${lastError}`);
}

export async function acceptLoanWithRetry(
  lenderPage: Page,
  loanId: string,
  phaseNum: number,
  lenderEmail: string,
  lenderPassword: string,
): Promise<void> {
  let lastError = '';

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      console.log(`[Lender] Phase ${phaseNum}: accepting loan ${loanId}, attempt ${attempt}/4...`);
      await lenderPage.bringToFront().catch(() => {});

      const lenderDetailPage = new LenderDetailPage(lenderPage);
      const lendingPageObj = new LendingPage(lenderPage);

      if (attempt > 1) {
        console.log(`[Lender] Refreshing the page (attempt ${attempt}) due to previous error...`);
        await lenderPage.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
        await lenderPage.waitForTimeout(3000);
      } else {
        await ensureLenderLoggedIn(lenderPage, lenderEmail, lenderPassword);
        await lenderDetailPage.open(loanId);
      }

      await lenderDetailPage.waitForPageLoaded();
      await lendingPageObj.submitTermsAndConfirm();
      const lendSuccess = await lendingPageObj.waitForTermsSubmissionResult();
      await lendingPageObj.closeTermsSubmissionResult();

      if (lendSuccess) {
        console.log(`[Lender] Phase ${phaseNum}: loan ${loanId} accepted successfully.`);
        return;
      }
      lastError = 'Application returned a failed lending result.';
    } catch (err: any) {
      lastError = err?.message || String(err);
    }

    if (attempt < 4) {
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }

  throw new Error(`[Lender] Phase ${phaseNum}: loan ${loanId} failed to lend after 4 attempts. Last error: ${lastError}`);
}

export async function captureLoanIdFromWallet(
  page: Page,
  walletPage: WalletPage,
  borrowerDetailPage: BorrowerDetailPage,
  assetName: string,
): Promise<string> {
  await walletPage.open();
  await walletPage.openNegotiationAssets();

  const negotiationCard = page.locator('#cards > div').filter({ has: page.locator('h1').filter({ hasText: assetName }) }).first();
  const isFoundInNegotiation = await negotiationCard.isVisible().catch(() => false);

  if (!isFoundInNegotiation) {
    console.log(`[Wallet] Card "${assetName}" not found in Negotiation tab. Checking Live loan tab...`);
    const liveLoanTab = page.locator('li:has-text("Live loan")').first();
    await liveLoanTab.click();
    await page.waitForTimeout(2000);
  }

  await walletPage.openNftCardByName(assetName);
  await borrowerDetailPage.waitForPageLoaded();

  const borrowerUrl = page.url();
  const urlParts = borrowerUrl.split('/').filter(Boolean);
  const loanId = urlParts.pop()?.split('?')[0];
  if (!loanId) {
    throw new Error(`Failed to extract loan ID from URL: ${borrowerUrl}`);
  }
  return loanId;
}

export async function clickRefinanceTab(page: Page): Promise<void> {
  const refinanceTabLocators = [
    page.getByRole('button', { name: /Refinance loan/i }),
    page.getByRole('tab', { name: /Refinance/i }),
    page.locator('button').filter({ hasText: /Refinance/i }),
    page.locator('li').filter({ hasText: /Refinance/i }),
    page.locator('a').filter({ hasText: /Refinance/i }),
    page.getByText('Refinance loan', { exact: false }),
    page.getByText('Refinance.', { exact: false }),
    page.getByText('Refinance', { exact: false }),
  ];

  let clicked = false;
  for (const locator of refinanceTabLocators) {
    const visibleInst = locator.filter({ visible: true }).first();
    if (await visibleInst.isVisible().catch(() => false)) {
      console.log(`[Borrower] Clicking refinance tab/button...`);
      await visibleInst.click();
      clicked = true;
      break;
    }
  }
  if (!clicked) {
    console.log(`[Borrower] Warning: Could not find visible Refinance tab sequentially. Trying fallback...`);
    await page.locator(':text-matches("Refinance", "i")').filter({ visible: true }).first().click().catch(() => {});
  }
  await page.waitForTimeout(1000);
}

export async function requestRefinanceWithRetry(
  page: Page,
  refinancePage: RefinanceRequestPage,
  phaseNum: number,
  options: LoanRequestOptions,
): Promise<void> {
  console.log(`[Borrower] Phase ${phaseNum}: checking if refinance is already requested...`);
  await clickRefinanceTab(page);

  const banner = page.getByText('under a refinance request', { exact: false }).first();
  const manageBtn = page.getByText('Manage Refinance Loan', { exact: false })
    .or(page.getByRole('button', { name: /Manage Refinance/i }))
    .first();
  const cancelBtn = page.getByRole('button', { name: /Cancel refinance/i })
    .or(page.getByRole('button', { name: /Cancel request/i }))
    .or(page.locator('text=Cancel Refinance Request'))
    .filter({ visible: true })
    .first();

  if (
    await banner.isVisible().catch(() => false) ||
    await manageBtn.isVisible().catch(() => false) ||
    await cancelBtn.isVisible().catch(() => false)
  ) {
    console.log(`[Borrower] Phase ${phaseNum}: Refinance is already requested (banner, Manage, or Cancel button detected). Skipping request submission.`);
    return;
  }

  await refinancePage.applyUpdateOptions(options);
  await refinancePage.expectUpdateEnabled(true);
  await refinancePage.submitUpdate();
  await refinancePage.confirmUpdate();
  const success = await refinancePage.waitForUpdateResult();
  expect(success, 'Expected refinance request to finish successfully').toBeTruthy();
  await refinancePage.closeUpdateResult();
  console.log(`[Borrower] Phase ${phaseNum}: refinance request created successfully.`);
}

export async function extractRefinanceLoanId(page: Page): Promise<string> {
  const label = page.locator('*:has-text("Loan ID :")').last();
  await expect(label).toBeVisible({ timeout: 15000 });

  const parent = label.locator('xpath=..');
  await expect(parent).toHaveText(/[a-fA-F0-9]{24}/, { timeout: 15000 });

  const text = await parent.innerText();
  const match = text.match(/[a-fA-F0-9]{24}/);
  if (match) {
    return match[0];
  }
  throw new Error(`Failed to extract refinance loan ID from text: "${text}"`);
}

export async function verifyLenderCannotAcceptRefinance(
  lenderPage: Page,
  loanId: string,
  lenderEmail: string,
  lenderPassword: string,
): Promise<void> {
  console.log(`[Lender Check] Verifying Lender (${lenderEmail}) cannot accept refinance for loan ${loanId}`);
  await lenderPage.bringToFront().catch(() => {});
  await ensureLenderLoggedIn(lenderPage, lenderEmail, lenderPassword);

  const lenderDetailPage = new LenderDetailPage(lenderPage);
  await lenderDetailPage.open(loanId);
  await lenderDetailPage.waitForPageLoaded();

  const termsTab = lenderPage.getByRole('tab', { name: 'Terms.', exact: true })
    .or(lenderPage.getByRole('tab', { name: 'Terms', exact: true }))
    .or(lenderPage.locator('button').filter({ hasText: /^Terms\.$/ }))
    .or(lenderPage.locator('button').filter({ hasText: /^Terms$/ }))
    .filter({ visible: true })
    .first();
  if (await termsTab.isVisible().catch(() => false)) {
    await termsTab.click();
    await lenderPage.waitForTimeout(1000);
  }

  const acceptBtn = lenderPage.locator('button:has-text("Accept")')
    .or(lenderPage.getByRole('button', { name: /Accept/i }))
    .filter({ visible: true })
    .first();
  const acceptVisible = await acceptBtn.isVisible().catch(() => false);
  const acceptEnabled = acceptVisible ? await acceptBtn.isEnabled().catch(() => false) : false;

  console.log(`[Lender Check] Accept button isVisible=${acceptVisible}, isEnabled=${acceptEnabled}`);
  expect(acceptVisible && acceptEnabled).toBeFalsy();
  console.log(`[Lender Check] Success: Accept is disabled/invisible for other lender.`);
}

export function setupConsoleFiltering(page: Page, prefix: string) {
  page.on('console', msg => {
    const text = msg.text();
    if (
      text.includes('MIXPANEL') ||
      text.includes('mixpanel') ||
      text.includes('socket.io') ||
      text.includes('Socket') ||
      text.includes('WebSocket') ||
      text.includes('autocapture') ||
      text.includes('violates the following Content Security Policy')
    ) {
      return;
    }
    console.log(`${prefix} [${msg.type()}] ${text}`);
  });
  page.on('pageerror', err => console.log(`${prefix} [PAGE ERROR] ${err.message}`));
}

export class LenderSessionManager {
  private lender1Context: BrowserContext | null = null;
  private lender1Page: Page | null = null;
  private lender2Context: BrowserContext | null = null;
  private lender2Page: Page | null = null;

  constructor(private readonly browser: Browser) {}

  async getLender1Page(): Promise<Page> {
    if (!this.lender1Page) {
      this.lender1Context = await this.browser.newContext();
      this.lender1Page = await this.lender1Context.newPage();
      setupConsoleFiltering(this.lender1Page, '[LENDER 1]');
    }
    return this.lender1Page;
  }

  async getLender2Page(): Promise<Page> {
    if (!this.lender2Page) {
      this.lender2Context = await this.browser.newContext();
      this.lender2Page = await this.lender2Context.newPage();
      setupConsoleFiltering(this.lender2Page, '[LENDER 2]');
    }
    return this.lender2Page;
  }

  async closeAll(): Promise<void> {
    if (this.lender1Context) {
      await this.lender1Context.close().catch(() => {});
    }
    if (this.lender2Context) {
      await this.lender2Context.close().catch(() => {});
    }
  }
}

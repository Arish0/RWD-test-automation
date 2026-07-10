import { test, expect } from '../../fixtures/testFixture';
import { LoginPage } from '../../pages/common/LoginPage';
import { BorrowerDetailPage } from '../../pages/borrower/BorrowerDetailPage';
import { RefinanceRequestPage } from '../../pages/borrower/RefinanceRequestPage';
import { BorrowRequestPage } from '../../pages/borrower/BorrowRequestPage';
import { WalletPage } from '../../pages/common/WalletPage';
import { getApr, getDuration, getLoanAmount, readUiConfig } from '../../utils/uiConfigHelper';
import {
  normalizeNftId,
  ensureBorrowerLoggedIn,
  ensureLenderLoggedIn,
  readNftNameFromDetail,
  createDirectLoanRequestWithRetry,
  submitConfiguredLoanRequest,
  captureLoanIdFromWallet,
  acceptLoanWithRetry,
  clickRefinanceTab,
  requestRefinanceWithRetry,
  extractRefinanceLoanId,
  setupConsoleFiltering,
  LenderSessionManager
} from '../shared/testHelpers';

async function runRefinanceFlows(
  page: any,
  loginPage: LoginPage,
  walletPage: WalletPage,
  lenderSession: LenderSessionManager,
  alterLoanAmount: boolean,
  configuredNftId: string | null,
) {
  const getLender1 = () => lenderSession.getLender1Page();
  const getLender2 = () => lenderSession.getLender2Page();

  try {
    let capturedLoanId: string | null = null;
    const excludedUserIds = new Set<string>([
      '6a195238909b2903456069bb',
      '69e203895dbd1b634136e1ed',
    ]);

    setupConsoleFiltering(page, '[BORROWER]');
    page.on('response', async (response: any) => {
      const status = response.status();
      const url = response.url();
      if (url.includes('/api/v3/market-place/')) {
        try {
          const method = response.request().method();
          const body = await response.text();
          
          if ((url.includes('/auth/me') || url.includes('/sign-in') || url.includes('/regulated-sign-in')) && (status === 200 || status === 201)) {
            try {
              const data = JSON.parse(body);
              const userId = data.data?._id || data.data?.id || data._id || data.id;
              if (userId && /^[a-fA-F0-9]{24}$/.test(userId)) {
                excludedUserIds.add(userId);
              }
            } catch (e) {}
          }

          if (url.endsWith('/loan-request') && method === 'POST' && (status === 200 || status === 201)) {
            try {
              const data = JSON.parse(body);
              const loanId = data.data?._id || data.data?.id || data._id || data.id;
              if (loanId && /^[a-fA-F0-9]{24}$/.test(loanId)) {
                console.log(`[NETWORK CAPTURE] Captured loan ID: ${loanId}`);
                capturedLoanId = loanId;
                return;
              }
            } catch (e) {}
          }

          if ((url.includes('/bids-for-loan-request') || url.includes('/loan-request/detail') || url.includes('/live-borrowing-list')) && method === 'GET') {
            try {
              const parsedUrl = new URL(url);
              const idParam = parsedUrl.searchParams.get('id') || parsedUrl.searchParams.get('loanId');
              if (idParam && /^[a-fA-F0-9]{24}$/.test(idParam)) {
                if (!excludedUserIds.has(idParam)) {
                  capturedLoanId = idParam;
                  return;
                }
              }
            } catch (e) {}
          }
        } catch (e) {}
      }
    });

    const uiConfig = readUiConfig();
    const borrowerEmailVal = process.env.REALWORLD_WEB2_EMAIL || uiConfig.borrowerEmail || 'brooklyn@yopmail.com';
    const borrowerPasswordVal = process.env.REALWORLD_WEB2_PASSWORD || uiConfig.borrowerPassword || 'Test@1233333';
    
    let lender1EmailVal = process.env.REALWORLD_LENDER_EMAIL || uiConfig.lenderEmail || 'harish@yopmail.com';
    let lender1PasswordVal = process.env.REALWORLD_LENDER_PASSWORD || uiConfig.lenderPassword || 'Test@1233333';
    
    let lender2EmailVal = process.env.REALWORLD_LENDER2_EMAIL || uiConfig.lender2Email || 'testingsparkout0123@gmail.com';
    let lender2PasswordVal = process.env.REALWORLD_LENDER2_PASSWORD || uiConfig.lender2Password || 'V_sarumathi2002@';

    // Conflict Resolution: If borrower is Harish, swap lenders to avoid self-lending conflict
    if (borrowerEmailVal.toLowerCase() === lender1EmailVal.toLowerCase()) {
      console.log(`[SETUP] Conflict detected: Borrower and Lender 1 are both ${borrowerEmailVal}. Swapping roles...`);
      lender1EmailVal = 'brooklyn@yopmail.com';
      lender1PasswordVal = 'Test@1233333';
      lender2EmailVal = process.env.REALWORLD_LENDER2_EMAIL || uiConfig.lender2Email || 'testingsparkout0123@gmail.com';
      lender2PasswordVal = process.env.REALWORLD_LENDER2_PASSWORD || uiConfig.lender2Password || 'V_sarumathi2002@';
    }

    const configuredLoanAmount = process.env.LOAN_AMOUNT || getLoanAmount(1000, 5000);
    const configuredApr = process.env.APR || getApr(10, 20);
    const configuredDuration = process.env.DURATION ? parseInt(process.env.DURATION, 10) : getDuration(90);

    console.log(`[CONFIG] Refinance E2E received borrower=${borrowerEmailVal}, lender1=${lender1EmailVal}, lender2=${lender2EmailVal}, alterLoanAmount=${alterLoanAmount}`);

    await loginPage.open();
    await loginPage.login(borrowerEmailVal, borrowerPasswordVal);
    await expect(page).toHaveURL(/\/(dashboard|my-wallet)/, { timeout: 30000 });

    const borrowRequestPage = new BorrowRequestPage(page);
    const borrowerDetailPage = new BorrowerDetailPage(page);
    const refinancePage = new RefinanceRequestPage(page);

    console.log(`\n========================================`);
    console.log(`STARTING E2E REFINANCE FOR NFT: ${configuredNftId || 'DISCOVERED NFT'}`);
    console.log(`========================================`);

    let activeLoanId = '';
    let assetName = '';
    let assetAppraisal = 'unknown';

    // 1. Initial State / Setup check for this specific NFT
    if (configuredNftId) {
      const detailUrl = `https://stagingmarket.realworld.fi/nft-detail/${configuredNftId}`;
      console.log(`[SETUP] Navigating to NFT detail page to check initial state: ${detailUrl}`);
      await page.goto(detailUrl, { waitUntil: 'domcontentloaded' });
      await ensureBorrowerLoggedIn(page, borrowerEmailVal, borrowerPasswordVal);
      if (!page.url().includes(`/nft-detail/${configuredNftId}`)) {
        await page.goto(detailUrl, { waitUntil: 'domcontentloaded' });
      }
      assetName = await readNftNameFromDetail(page, configuredNftId);

      const requestBtn = page.getByRole('tab', { name: /Make Loan Offer/i })
        .or(page.getByRole('button', { name: /Request loan/i }))
        .or(page.getByRole('link', { name: /Request loan/i }))
        .filter({ visible: true });

      const viewDetailsBtn = page.getByRole('button', { name: /View loan details/i })
        .or(page.getByRole('link', { name: /View loan details/i }))
        .or(page.locator('text=View loan details'))
        .filter({ visible: true });

      await expect(requestBtn.or(viewDetailsBtn).first()).toBeVisible({ timeout: 45000 });

      if (await viewDetailsBtn.first().isVisible().catch(() => false)) {
        console.log(`[SETUP] View loan details button is visible. Clicking to inspect...`);
        await viewDetailsBtn.first().click();
        await expect(page).toHaveURL(/\/(borrow-detail|lending-detail)\//, { timeout: 30000 });
        
        await borrowerDetailPage.waitForPageLoaded();
        await page.waitForTimeout(5000);

        const repayButton = page.locator('button.repay_loan')
          .or(page.getByRole('button', { name: /Pay Full Balance/i }))
          .filter({ visible: true });

        // Check if there is an active live loan before selecting the refinance tab (which hides the repayment panel/button)
        const isLive = await repayButton.first().isVisible().catch(() => false);

        await clickRefinanceTab(page);
        const manageBtn = page.getByText('Manage Refinance Loan', { exact: false })
          .or(page.getByRole('button', { name: /Manage Refinance/i }))
          .first();
        const cancelBtn = page.getByRole('button', { name: /Cancel refinance/i })
          .or(page.getByRole('button', { name: /Cancel request/i }))
          .or(page.locator('text=Cancel Refinance Request'))
          .filter({ visible: true })
          .first();

        if (
          await manageBtn.isVisible().catch(() => false) ||
          await cancelBtn.isVisible().catch(() => false)
        ) {
          // Navigate to public NFT details where the refinance request Loan ID is displayed
          const detailUrl = `https://stagingmarket.realworld.fi/nft-detail/${configuredNftId}`;
          const lender1 = await getLender1();
          await lender1.bringToFront();
          await lender1.goto(detailUrl);
          await ensureLenderLoggedIn(lender1, lender1EmailVal, lender1PasswordVal);
          if (!lender1.url().includes('/nft-detail/')) {
            await lender1.goto(detailUrl);
          }

          const refinanceBanner = lender1.getByText('under a refinance request', { exact: false }).first();
          let isBannerVisible = false;
          for (let attempt = 1; attempt <= 8; attempt++) {
            isBannerVisible = await refinanceBanner.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
            if (isBannerVisible) {
              break;
            }
            console.log(`[Lender] Refinance banner not visible (attempt ${attempt}/8). Reloading page...`);
            await lender1.reload();
            await lender1.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
          }
          await expect(refinanceBanner, 'Expected refinance banner to be visible').toBeVisible({ timeout: 5000 });

          const refinanceId = await extractRefinanceLoanId(lender1);
          console.log(`[SETUP] Detected existing active refinance request: ${refinanceId}. Accepting it...`);
          await acceptLoanWithRetry(await getLender1(), refinanceId, 1, lender1EmailVal, lender1PasswordVal).catch(async (e) => {
            console.log(`[SETUP] Lender 1 accept failed (${e.message}), trying Lender 2...`);
            await acceptLoanWithRetry(await getLender2(), refinanceId, 1, lender2EmailVal, lender2PasswordVal);
          });
          // Transition to the new live loan ID
          await page.bringToFront();
          await refinancePage.openFirstActiveCollateral();
          const newBorrowerUrl = page.url();
          const newUrlParts = newBorrowerUrl.split('/').filter(Boolean);
          activeLoanId = newUrlParts.pop()?.split('?')[0] || '';
          console.log(`[SETUP] Refinance lended. Active loan ID is now: ${activeLoanId}`);
        } else if (isLive) {
          const currentUrl = page.url();
          const urlParts = currentUrl.split('/').filter(Boolean);
          activeLoanId = urlParts.pop()?.split('?')[0] || '';
          console.log(`[SETUP] Detected existing active live loan ID: ${activeLoanId}`);
        } else {
          // It's a pending initial loan request (collateral phase)
          const currentUrl = page.url();
          const urlParts = currentUrl.split('/').filter(Boolean);
          const initialLoanId = urlParts.pop()?.split('?')[0] || '';
          console.log(`[SETUP] Detected pending initial loan request: ${initialLoanId}. Accepting it...`);
          await acceptLoanWithRetry(await getLender1(), initialLoanId, 1, lender1EmailVal, lender1PasswordVal);
          activeLoanId = initialLoanId;
          console.log(`[SETUP] Initial loan lended. Active loan ID is now: ${activeLoanId}`);
        }
      }
    } else {
      console.log('[SETUP] Finding an available NFT in borrowable assets...');
      await walletPage.open();
      await walletPage.openAvailableAssets();
      const count = await walletPage.borrowableNftCount();
      if (count > 0) {
        assetName = await walletPage.nftName(0);
        assetAppraisal = await walletPage.getAppraisal(0).catch(() => 'unknown');
        console.log(`[SETUP] Found available NFT: "${assetName}"`);
      }
    }

    // If activeLoanId is empty, we must create the initial loan!
    if (!activeLoanId) {
      let tempLoanId: string | null = null;
      if (configuredNftId) {
        await createDirectLoanRequestWithRetry(
          page,
          borrowRequestPage,
          configuredNftId,
          1,
          {
            loanAmount: configuredLoanAmount,
            currency: '$RW',
            durationDays: configuredDuration,
            apr: configuredApr,
            interestRepayment: 'Monthly', // Monthly loan
            allowEarlyRepayment: 'Yes',
          },
          borrowerEmailVal,
          borrowerPasswordVal,
        );
        tempLoanId = capturedLoanId;
      } else {
        await walletPage.open();
        await walletPage.openAvailableAssets();
        await walletPage.requestLoanForNftByNameAndAppraisal(assetName, assetAppraisal);
        await borrowRequestPage.waitForLoanForm();
        await submitConfiguredLoanRequest(page, borrowRequestPage, {
          loanAmount: configuredLoanAmount,
          currency: '$RW',
          durationDays: configuredDuration,
          apr: configuredApr,
          interestRepayment: 'Monthly', // Monthly loan
          allowEarlyRepayment: 'Yes',
        });
        tempLoanId = capturedLoanId;
      }

      if (!tempLoanId) {
        for (let i = 0; i < 15 && !tempLoanId; i++) {
          await page.waitForTimeout(1000);
          tempLoanId = capturedLoanId;
        }
      }
      if (!tempLoanId) {
        tempLoanId = await captureLoanIdFromWallet(page, walletPage, borrowerDetailPage, assetName);
      }
      activeLoanId = tempLoanId || '';
      console.log(`Created initial monthly Loan ID: ${activeLoanId}`);

      const repayButton = page.locator('button.repay_loan')
        .or(page.getByRole('button', { name: /Pay Full Balance/i }))
        .filter({ visible: true });
      const isAlreadyLive = await repayButton.first().isVisible().catch(() => false);

      if (isAlreadyLive) {
        console.log(`[SETUP] Loan ${activeLoanId} is already active/live. Skipping lender acceptance.`);
      } else {
        // Lender accepts initial loan to make it live
        await acceptLoanWithRetry(await getLender1(), activeLoanId, 1, lender1EmailVal, lender1PasswordVal);
      }
    }

    // 2. Navigating borrower to live loan detail page
    console.log(`Navigating borrower to live loan: ${activeLoanId}`);
    await page.bringToFront();
    await borrowerDetailPage.open(activeLoanId);
    await ensureBorrowerLoggedIn(page, borrowerEmailVal, borrowerPasswordVal);
    if (!page.url().includes(`/borrow-detail/${activeLoanId}`)) {
      await borrowerDetailPage.open(activeLoanId);
    }
    await borrowerDetailPage.waitForPageLoaded();

    // 3. Borrower pays installment (monthly interest payment)
    console.log(`[Borrower] Paying monthly interest installment...`);
    let monthlySuccess = false;
    let notDue = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await borrowerDetailPage.repayMonthlyInterest();
        monthlySuccess = await borrowerDetailPage.waitForRepaymentResult();
        if (!monthlySuccess) {
          const errorText = page.locator('.modal-body').or(page.locator('.modal')).filter({ visible: true }).first();
          const textContent = (await errorText.textContent().catch(() => '')) || '';
          if (textContent.toLowerCase().includes('not due yet') || textContent.toLowerCase().includes('already paid')) {
            console.log('[Borrower] Repayment note: Installment is not due yet or already paid. Bypassing...');
            notDue = true;
            monthlySuccess = true;
          }
        }
        await borrowerDetailPage.closeRepaymentResult();
        if (monthlySuccess || notDue) {
          break;
        }
      } catch (err: any) {
        if (err?.message?.includes('Installment not due yet')) {
          console.log('[Borrower] Repayment note: Installment is not due yet (button not visible). Bypassing...');
          notDue = true;
          break;
        }
        console.log(`[Borrower] Monthly interest payment attempt ${attempt}/3 failed: ${err?.message || err}. Retrying...`);
        await page.reload();
        await borrowerDetailPage.waitForPageLoaded();
      }
    }
    expect(monthlySuccess || notDue).toBeTruthy();
    console.log('[Borrower] Monthly interest installment payment successful.');
    await page.waitForTimeout(3000);
    await page.reload();
    await borrowerDetailPage.waitForPageLoaded();

    // 4. Borrower requests refinance changing interest repayment to End of loan
    console.log(`[Borrower] Requesting refinance with End of Loan repayment...`);
    const targetRefinanceApr = String(Number(configuredApr) + 1);
    await requestRefinanceWithRetry(page, refinancePage, 1, {
      loanAmount: alterLoanAmount ? String(Number(configuredLoanAmount) + 500) : configuredLoanAmount,
      currency: '$RW',
      durationDays: configuredDuration,
      apr: targetRefinanceApr,
      interestRepayment: 'End of loan', // CHANGED to End of loan!
      allowEarlyRepayment: 'Yes',
    });

    // 5. Navigate to public NFT details to extract refinance loan ID
    console.log(`Navigating to public NFT detail page...`);
    let detailUrl = '';
    if (configuredNftId) {
      detailUrl = `https://stagingmarket.realworld.fi/nft-detail/${configuredNftId}`;
    } else {
      const viewAssetBtn = page.getByRole('button', { name: /View Asset/i })
        .or(page.locator('button:has-text("View Asset")'))
        .filter({ visible: true })
        .first();
      await expect(viewAssetBtn).toBeVisible({ timeout: 20000 });
      await viewAssetBtn.scrollIntoViewIfNeeded();
      await viewAssetBtn.click();
      await page.waitForURL(/\/nft-detail\//, { timeout: 30000 });
      detailUrl = page.url();
    }

    const lender1 = await getLender1();
    await lender1.bringToFront();
    await lender1.goto(detailUrl);
    await ensureLenderLoggedIn(lender1, lender1EmailVal, lender1PasswordVal);
    if (!lender1.url().includes('/nft-detail/')) {
      await lender1.goto(detailUrl);
    }

    const refinanceBanner = lender1.getByText('under a refinance request', { exact: false }).first();
    let isBannerVisible = false;
    for (let attempt = 1; attempt <= 8; attempt++) {
      isBannerVisible = await refinanceBanner.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
      if (isBannerVisible) {
        break;
      }
      console.log(`[Lender] Refinance banner not visible (attempt ${attempt}/8). Reloading page...`);
      await lender1.reload();
      await lender1.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    }
    await expect(refinanceBanner, 'Expected refinance banner to be visible').toBeVisible({ timeout: 5000 });

    const refinanceLoanId = await extractRefinanceLoanId(lender1);
    console.log(`Target Refinance Request Loan ID: ${refinanceLoanId}`);

    // Lender accepts the refinance request
    await acceptLoanWithRetry(await getLender1(), refinanceLoanId, 1, lender1EmailVal, lender1PasswordVal);

    // Transition activeLoanId to the new refinance loan ID
    console.log(`Refinance lended successfully! Finding new Loan ID...`);
    await page.bringToFront();
    await refinancePage.openFirstActiveCollateral();
    const newBorrowerUrl = page.url();
    const newUrlParts = newBorrowerUrl.split('/').filter(Boolean);
    const newLoanId = newUrlParts.pop()?.split('?')[0] || '';
    console.log(`Captured new live Loan ID: ${newLoanId}`);
    activeLoanId = newLoanId;

    // 6. Borrower repays the refinance loan completely to release the NFT
    console.log(`[Borrower] Repaying final live refinance loan to return NFT to wallet...`);
    let repaySuccess = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await page.bringToFront();
        await borrowerDetailPage.open(activeLoanId);
        await ensureBorrowerLoggedIn(page, borrowerEmailVal, borrowerPasswordVal);
        if (!page.url().includes(`/borrow-detail/${activeLoanId}`)) {
          await borrowerDetailPage.open(activeLoanId);
        }
        await borrowerDetailPage.waitForPageLoaded();

        await borrowerDetailPage.repayLoan(activeLoanId);
        repaySuccess = await borrowerDetailPage.waitForRepaymentResult();
        await borrowerDetailPage.closeRepaymentResult();
        if (repaySuccess) {
          break;
        }
      } catch (err: any) {
        console.log(`[Borrower] Final repayment attempt ${attempt}/3 failed: ${err?.message || err}. Retrying...`);
      }
    }
    expect(repaySuccess).toBeTruthy();
    console.log(`Final refinance loan fully repaid. Refinance flow completed successfully for NFT.`);

    // Wait a few seconds for blockchain sync
    await page.waitForTimeout(5000);

    console.log('=== TEST COMPLETED SUCCESSFULLY ===');
  } finally {
    // Keep lender contexts open until all tests pass
  }
}

const uiConfig = readUiConfig();
const rawNftId = process.env.NFT_ID || uiConfig.nftId;
const nftIdArray = rawNftId ? rawNftId.split(',').map((s: string) => s.trim()).filter(Boolean) : [];
const itemsToProcess = nftIdArray.length > 0 ? nftIdArray : [null];

test.describe('E2E Refinance Flows', () => {
  // Run E2E flows in parallel threads simultaneously
  test.describe.configure({ mode: 'parallel' });

  let lenderSession: LenderSessionManager;

  test.beforeEach(async ({ browser }) => {
    lenderSession = new LenderSessionManager(browser);
  });

  test.afterEach(async () => {
    if (lenderSession) {
      await lenderSession.closeAll();
    }
  });

  for (const nftId of itemsToProcess) {
    const normalizedId = nftId ? normalizeNftId(nftId) : null;
    test(`completes refinance E2E flow for NFT ${normalizedId || 'discovered'}`, async ({
      loginPage,
      walletPage,
      page,
    }) => {
      test.setTimeout(1800000); // 30 minutes per E2E flow
      console.log(`=== RUNNING REFINANCE FOR NFT ${normalizedId || 'discovered'} ===`);
      await runRefinanceFlows(page, loginPage, walletPage, lenderSession, false, normalizedId);
    });
  }
});

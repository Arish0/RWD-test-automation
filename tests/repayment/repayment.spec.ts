import { test, expect } from '../../fixtures/testFixture';
import { type Browser, type Page, type BrowserContext } from '@playwright/test';
import { BorrowService } from '../../services/borrower/BorrowService';
import { LoginPage } from '../../pages/common/LoginPage';
import { BorrowerDetailPage } from '../../pages/borrower/BorrowerDetailPage';
import { LenderDetailPage } from '../../pages/lender/LenderDetailPage';
import { LendingPage } from '../../pages/lender/LendingPage';
import { BorrowRequestPage, LoanRequestOptions } from '../../pages/borrower/BorrowRequestPage';
import { WalletPage } from '../../pages/common/WalletPage';
import { getApr, getDuration, getLoanAmount, readUiConfig } from '../../utils/uiConfigHelper';
import {
  normalizeNftId,
  dismissResultOrBackdrop,
  ensureBorrowerLoggedIn,
  ensureLenderLoggedIn,
  readNftNameFromDetail,
  createDirectLoanRequestWithRetry,
  submitConfiguredLoanRequest,
  acceptLoanWithRetry,
  captureLoanIdFromWallet,
  setupConsoleFiltering
} from '../shared/testHelpers';

type RepaymentPhase = {
  phaseNum: number;
  earlyRepayment: 'Yes';
  interestRepayment: 'End of loan' | 'Monthly';
  payMonthlyFirst: boolean;
} | {
  phaseNum: number;
  earlyRepayment: 'No';
  interestRepayment: 'End of loan' | 'Monthly';
  payMonthlyFirst: boolean;
};

test.describe('Borrower loan repayment flows', () => {
  test('completes repayment phases using configured borrower, lender, and NFT collateral', async ({
    loginPage,
    walletPage,
    page,
    browser,
  }) => {
    test.setTimeout(1800000);

    let lenderContext: BrowserContext | null = null;
    let lenderPage: Page | null = null;

    try {
      let capturedLoanId: string | null = null;
      const excludedUserIds = new Set<string>([
        '6a195238909b2903456069bb', // brooklyn user ID
        '69e203895dbd1b634136e1ed', // harish user ID
      ]);

      setupConsoleFiltering(page, '[BORROWER]');
      page.on('response', async (response: any) => {
        const status = response.status();
        const url = response.url();
        if (url.includes('/api/v3/market-place/')) {
          try {
            const method = response.request().method();
            const body = await response.text();
            
            // Capture user IDs to exclude them from loan IDs
            if ((url.includes('/auth/me') || url.includes('/sign-in') || url.includes('/regulated-sign-in')) && (status === 200 || status === 201)) {
              try {
                const data = JSON.parse(body);
                const userId = data.data?._id || data.data?.id || data._id || data.id;
                if (userId && /^[a-fA-F0-9]{24}$/.test(userId)) {
                  excludedUserIds.add(userId);
                }
              } catch (e) {}
            }

            // 1. Precise loan request creation capture (POST /loan-request)
            if (url.endsWith('/loan-request') && method === 'POST' && (status === 200 || status === 201)) {
              try {
                const data = JSON.parse(body);
                const loanId = data.data?._id || data.data?.id || data._id || data.id;
                if (loanId && /^[a-fA-F0-9]{24}$/.test(loanId)) {
                  capturedLoanId = loanId;
                  return;
                }
              } catch (e) {}
            }

            // 2. Precise active negotiation list fetch or bids fetch capture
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
      const lenderEmailVal = process.env.REALWORLD_LENDER_EMAIL || uiConfig.lenderEmail || 'harish@yopmail.com';
      const lenderPasswordVal = process.env.REALWORLD_LENDER_PASSWORD || uiConfig.lenderPassword || 'Test@1233333';
      const configuredLoanAmount = process.env.LOAN_AMOUNT || getLoanAmount(1000, 5000);
      const configuredApr = process.env.APR || getApr(10, 20);
      const configuredDuration = process.env.DURATION ? parseInt(process.env.DURATION, 10) : getDuration(90);
      const configuredNftId = normalizeNftId(process.env.NFT_ID || uiConfig.nftId);

      console.log(
        `[CONFIG] Repayment flow received borrower=${borrowerEmailVal}, lender=${lenderEmailVal}, ` +
        `amount=${configuredLoanAmount}, apr=${configuredApr}, duration=${configuredDuration}, ` +
        `nftId=${configuredNftId || 'wallet-discovery'}`,
      );

      await loginPage.open();
      await loginPage.login(borrowerEmailVal, borrowerPasswordVal);
      await expect(page).toHaveURL(/\/(dashboard|my-wallet)/, { timeout: 30000 });
      await walletPage.open();

      const borrowService = new BorrowService(page);
      console.log('[CLEANUP] Attempting to cancel any leftover negotiation request to free up the NFT...');
      const cancelled = await borrowService.cancelFirstWalletLoanRequestIfPresent(walletPage).catch(() => false);
      if (cancelled) {
        console.log('[CLEANUP] Cancelled leftover negotiation request. Waiting 10 seconds for blockchain sync...');
        await page.waitForTimeout(10000);
        await walletPage.open();
      }

      const borrowRequestPage = new BorrowRequestPage(page);
      const borrowerDetailPage = new BorrowerDetailPage(page);

      const phases: RepaymentPhase[] = [
        { phaseNum: 1, earlyRepayment: 'Yes', interestRepayment: 'End of loan', payMonthlyFirst: false },
        { phaseNum: 2, earlyRepayment: 'No', interestRepayment: 'End of loan', payMonthlyFirst: false },
        { phaseNum: 3, earlyRepayment: 'Yes', interestRepayment: 'Monthly', payMonthlyFirst: true },
        { phaseNum: 4, earlyRepayment: 'No', interestRepayment: 'End of loan', payMonthlyFirst: true },
        { phaseNum: 5, earlyRepayment: 'Yes', interestRepayment: 'Monthly', payMonthlyFirst: false },
        { phaseNum: 6, earlyRepayment: 'No', interestRepayment: 'End of loan', payMonthlyFirst: false },
      ];

      let assetName = '';
      let assetAppraisal = '';
      let phase1Success = false;
      const MAX_CYCLES = 2;

      if (configuredNftId) {
        assetName = await createDirectLoanRequestWithRetry(
          page,
          borrowRequestPage,
          configuredNftId,
          phases[0].phaseNum,
          {
            loanAmount: configuredLoanAmount,
            currency: '$RW',
            durationDays: configuredDuration,
            apr: configuredApr,
            interestRepayment: phases[0].interestRepayment,
            allowEarlyRepayment: phases[0].earlyRepayment,
          },
          borrowerEmailVal,
          borrowerPasswordVal,
        );
        assetAppraisal = 'unknown';
        phase1Success = true;
      } else {
        for (let cycle = 1; cycle <= MAX_CYCLES; cycle++) {
          console.log(`\n--- Starting NFT Discovery Cycle ${cycle}/${MAX_CYCLES} ---`);
          await walletPage.open();
          await walletPage.openAvailableAssets();

          const currentCount = await walletPage.borrowableNftCount();
          if (cycle > 1 || currentCount === 0) {
            console.log('Attempting to free up an owned NFT by cancelling any negotiation request...');
            const cancelled = await borrowService.cancelFirstWalletLoanRequestIfPresent(walletPage);
            if (cancelled) {
              console.log('Cancelled negotiation request. Waiting 10 seconds for blockchain state to sync...');
              await page.waitForTimeout(10000);
            }
            await walletPage.openAvailableAssets();
          }

          const initialCount = await walletPage.borrowableNftCount();
          console.log(`Found ${initialCount} borrowable NFTs in available assets.`);

          for (let i = 0; ; i++) {
            const refreshedCount = await walletPage.borrowableNftCount();
            if (i >= refreshedCount) {
              console.log(`Stopping discovery loop at index ${i}; only ${refreshedCount} borrowable NFTs are currently available after refresh.`);
              break;
            }

            let name = '';
            let appraisal = 'unknown';
            try {
              name = await walletPage.nftName(i);
              appraisal = await walletPage.getAppraisal(i).catch(() => 'unknown');
            } catch (err: any) {
              console.log(`Skipping borrowable NFT index ${i}; wallet list changed while reading card: ${err.message}`);
              break;
            }

            console.log(`Checking NFT "${name}" (Appraisal: "${appraisal}") at index ${i}...`);
            try {
              await walletPage.requestLoanForNft(i);
              await borrowRequestPage.waitForLoanForm();

              const success = await submitConfiguredLoanRequest(page, borrowRequestPage, {
                loanAmount: configuredLoanAmount,
                currency: '$RW',
                durationDays: configuredDuration,
                apr: configuredApr,
                interestRepayment: 'End of loan',
                allowEarlyRepayment: 'Yes',
              });

              if (success) {
                console.log(`NFT "${name}" with appraisal "${appraisal}" is borrowable and Phase 1 loan request was created successfully!`);
                assetName = name;
                assetAppraisal = appraisal;
                phase1Success = true;
                break;
              }

              console.log(`NFT "${name}" loan request failed.`);
            } catch (err: any) {
              console.log(`Error testing NFT "${name}": ${err.message}`);
              await dismissResultOrBackdrop(page);
            }

            await dismissResultOrBackdrop(page);
            await walletPage.open();
            await walletPage.openAvailableAssets();
          }

          if (phase1Success) {
            break;
          }

          console.log(`Cycle ${cycle} finished. No borrowable NFTs succeeded. Waiting 10 seconds before next cycle...`);
          await page.waitForTimeout(10000);
        }
      }

      if (!phase1Success || !assetName) {
        throw new Error('All configured/available NFTs failed to create a loan request after all retry attempts.');
      }

      console.log(`Using NFT collateral: "${assetName}" (Appraisal: "${assetAppraisal}") for all repayment phases.`);

      for (const phase of phases) {
        console.log(`\n========================================`);
        console.log(`STARTING PHASE ${phase.phaseNum}/6`);
        console.log(`Early Repayment: ${phase.earlyRepayment}, Interest Repayment: ${phase.interestRepayment}`);
        console.log(`========================================`);

        if (phase.phaseNum === 1) {
          console.log('Phase 1 loan request already created during NFT setup.');
        } else if (configuredNftId) {
          capturedLoanId = null;
          assetName = await createDirectLoanRequestWithRetry(
            page,
            borrowRequestPage,
            configuredNftId,
            phase.phaseNum,
            {
              loanAmount: configuredLoanAmount,
              currency: '$RW',
              durationDays: configuredDuration,
              apr: configuredApr,
              interestRepayment: phase.interestRepayment,
              allowEarlyRepayment: phase.earlyRepayment,
            },
            borrowerEmailVal,
            borrowerPasswordVal,
          );
        } else {
          await walletPage.open();
          await walletPage.requestLoanForNftByNameAndAppraisal(assetName, assetAppraisal);
          await borrowRequestPage.waitForLoanForm();

          capturedLoanId = null;
          await submitConfiguredLoanRequest(page, borrowRequestPage, {
            loanAmount: configuredLoanAmount,
            currency: '$RW',
            durationDays: configuredDuration,
            apr: configuredApr,
            interestRepayment: phase.interestRepayment,
            allowEarlyRepayment: phase.earlyRepayment,
          });
        }

        // Wait for the captured loan ID with a timeout
        let loanId: string | null = capturedLoanId;
        if (!loanId) {
          console.log(`[CAPTURE] Loan ID not captured via network interception. Waiting a few seconds...`);
          for (let i = 0; i < 15 && !loanId; i++) {
            await page.waitForTimeout(1000);
            loanId = capturedLoanId;
          }
        }

        if (!loanId) {
          console.log(`[CAPTURE] Warning: Loan ID still not captured. Falling back to wallet-based URL extraction...`);
          loanId = await captureLoanIdFromWallet(page, walletPage, borrowerDetailPage, assetName);
        } else {
          console.log(`[CAPTURE] Successfully captured loan ID via network interception: ${loanId}`);
        }

        const activeLoanId = loanId || '';
        console.log(`Phase ${phase.phaseNum} Loan ID: ${activeLoanId}`);

        if (!lenderContext || !lenderPage) {
          console.log(`[Lender] Creating persistent lender browser context and page...`);
          lenderContext = await browser.newContext();
          lenderPage = await lenderContext.newPage();
          setupConsoleFiltering(lenderPage, '[LENDER]');
        }

        await acceptLoanWithRetry(lenderPage, activeLoanId, phase.phaseNum, lenderEmailVal, lenderPasswordVal);

        await page.bringToFront();
        console.log(`[Borrower] Phase ${phase.phaseNum}: Navigating directly to borrower detail page for loan ${activeLoanId}`);
        await borrowerDetailPage.open(activeLoanId);
        
        await ensureBorrowerLoggedIn(page, borrowerEmailVal, borrowerPasswordVal);
        if (!page.url().includes(`/borrow-detail/${activeLoanId}`)) {
          console.log(`[Borrower] Re-navigating to borrower detail page after login...`);
          await borrowerDetailPage.open(activeLoanId);
        }
        
        await borrowerDetailPage.waitForPageLoaded();

        if (phase.payMonthlyFirst) {
          console.log(`[Borrower] Phase ${phase.phaseNum}: Paying monthly interest first...`);
          await borrowerDetailPage.repayMonthlyInterest();
          const monthlySuccess = await borrowerDetailPage.waitForRepaymentResult();
          await borrowerDetailPage.closeRepaymentResult();
          expect(monthlySuccess).toBeTruthy();
          console.log('[Borrower] Monthly interest payment successful.');

          await page.waitForTimeout(3000);
          await page.reload();
          await borrowerDetailPage.waitForPageLoaded();
        }

        console.log(`[Borrower] Phase ${phase.phaseNum}: Paying full balance (Pay Full Balance)...`);
        await borrowerDetailPage.repayLoan();
        const fullSuccess = await borrowerDetailPage.waitForRepaymentResult();
        await borrowerDetailPage.closeRepaymentResult();
        expect(fullSuccess).toBeTruthy();
        console.log(`[Borrower] Phase ${phase.phaseNum} full repayment successful.`);

        await page.waitForTimeout(5000);
        await walletPage.open();
        await walletPage.openAvailableAssets();

        let returnedCard = page.locator('#cards > div')
          .filter({ has: page.locator('h1', { hasText: assetName }) });
        if (assetAppraisal && assetAppraisal !== 'unknown') {
          returnedCard = returnedCard.filter({ hasText: assetAppraisal });
        }
        await expect(returnedCard.first()).toBeVisible({ timeout: 45000 });
        console.log(`Phase ${phase.phaseNum} complete! NFT successfully returned to Available assets.`);
      }
    } finally {
      if (lenderContext) {
        console.log('[CLEANUP] Closing persistent lender browser context...');
        await lenderContext.close().catch(() => {});
      }
    }
  });
});

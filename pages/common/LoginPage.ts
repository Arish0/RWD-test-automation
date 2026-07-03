import { ROUTES } from '../../config/constants';
import { loginLocators } from '../../locators/common/login.locator';
import { BasePage } from './BasePage';
import { WalletPage } from './WalletPage';

export class LoginPage extends BasePage {
  async open(): Promise<void> {
    await this.goto(ROUTES.login);
  }

  async login(email: string, password: string): Promise<void> {
    let lastError: Error | null = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const profileButton = this.page.locator('.profile-btn, .avatar, button:has-text("Brook"), button:has-text("Hari")').first();
        const url = this.page.url();
        if (
          url.includes('/dashboard') ||
          url.includes('/my-wallet') ||
          url.includes('/lend') ||
          (await profileButton.isVisible().catch(() => false))
        ) {
          console.log(`[LOGIN] User is already logged in (URL: ${url}). Skipping credentials form.`);
          return;
        }

        if (attempt > 1) {
          console.log(`[LOGIN] Retry attempt ${attempt}/3 after failure: ${lastError?.message}. Reloading page...`);
          await this.open();
          await this.page.waitForTimeout(3000);

          const urlAfterOpen = this.page.url();
          if (
            urlAfterOpen.includes('/dashboard') ||
            urlAfterOpen.includes('/my-wallet') ||
            urlAfterOpen.includes('/lend')
          ) {
            console.log(`[LOGIN] Redirected to logged-in URL after open: ${urlAfterOpen}. Success.`);
            return;
          }
        }
        await this._loginInternal(email, password);
        return; // Success!
      } catch (e: any) {
        lastError = e;
      }
    }
    throw lastError || new Error(`Login failed for ${email}`);
  }

  async _loginInternal(email: string, password: string): Promise<void> {
    console.log(`[LOGIN] Attempting web2 login for ${email}`);

    await this.fill(loginLocators.emailInput, email);
    await this.fill(loginLocators.passwordInput, password);

    const authMeResponse = this.page
      .waitForResponse(
        response =>
          response.url().includes('/api/v3/market-place/auth/me') &&
          response.request().method() === 'GET' &&
          response.status() === 200,
        { timeout: 15000 },
      )
      .catch(() => null);

    const redirectPromise = this.page.waitForURL(
      url =>
        url.pathname.includes('/dashboard') ||
        url.pathname.includes('/my-wallet') ||
        url.pathname.includes('/lend'),
      { timeout: 15000 }
    ).catch(() => null);

    await this.click(loginLocators.submitButton);

    const result = await Promise.race([
      authMeResponse.then(res => ({ type: 'response' as const, val: res })),
      redirectPromise.then(url => ({ type: 'redirect' as const, val: url }))
    ]);

    if (!result || (result.type === 'response' && !result.val)) {
      const currentUrl = this.page.url();
      if (
        currentUrl.includes('/dashboard') ||
        currentUrl.includes('/my-wallet') ||
        currentUrl.includes('/lend')
      ) {
        console.log(`[LOGIN] Auth/me response not captured but logged-in URL detected: ${currentUrl}. Proceeding.`);
      } else {
        const loginError = this.page.locator(loginLocators.errorMessage);
        const errorText = (await loginError.textContent({ timeout: 2000 }).catch(() => null))?.trim();
        throw new Error(
          [
            `Login did not authenticate for ${email}.`,
            'Expected a successful redirect or GET /api/v3/market-place/auth/me after submitting credentials.',
            errorText ? `Login UI error: ${errorText}` : '',
            `Current URL: ${currentUrl}`,
          ]
            .filter(Boolean)
            .join(' '),
        );
      }
    } else {
      if (result.type === 'response' && result.val) {
        const response = result.val;
        console.log(`[LOGIN] Authenticated ${email} with /auth/me status ${response.status()}`);
        try {
          const bodyText = await response.text().catch(() => '');
          console.log(`[LOGIN] /auth/me response body: ${bodyText}`);
          if (bodyText) {
            const data = JSON.parse(bodyText);
            const actualEmail = data.email || data.user?.email || data.data?.email || data.data?.user?.email;
            if (actualEmail && actualEmail.toLowerCase() !== email.toLowerCase()) {
              throw new Error(`Auth mismatch: /auth/me returned user "${actualEmail}", but expected login was "${email}"`);
            }
          }
        } catch (e: any) {
          console.log(`[LOGIN] Profile email verification info: ${e.message || e}`);
          if (e.message && e.message.includes('Auth mismatch')) {
            throw e;
          }
        }
      } else {
        console.log(`[LOGIN] Successfully logged in via redirect to ${this.page.url()}`);
      }
    }
  }

  async goToWallet(): Promise<WalletPage> {
    const walletPage = new WalletPage(this.page);
    await walletPage.open();
    return walletPage;
  }
}

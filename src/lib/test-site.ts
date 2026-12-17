// Server only. The hosted test site has no email, so a signing code could never be read there.

/**
 * The code to show on screen, only on a site that has the test sign-ins switched on and no email
 * service. Everywhere else this is undefined and the code goes by email alone.
 */
export const codeForTestSite = (code: string): string | undefined =>
  ["1", "true"].includes(process.env.NEXT_PUBLIC_TEST_LOGINS ?? "") && !process.env.RESEND_API_KEY ? code : undefined;

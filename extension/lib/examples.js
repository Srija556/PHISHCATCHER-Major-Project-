// Curated legitimate and phishing-pattern examples for testing PhishCatcher safely.
// Phishing examples use RFC 2606 (.test) and RFC 5737 (TEST-NET) addresses with realistic cloned-page HTML
// so users can test full 48-feature ML + Shapley detection without visiting live malicious sites.

export const LEGITIMATE_EXAMPLES = [
  {
    label: "GitHub Login",
    url: "https://github.com/login",
    note: "Official HTTPS developer login page",
  },
  {
    label: "Wikipedia",
    url: "https://www.wikipedia.org/",
    note: "Established encyclopaedia domain",
  },
  {
    label: "Python.org",
    url: "https://www.python.org/",
    note: "Official Python software foundation site",
  },
];

export const PHISHING_EXAMPLES = [
  {
    label: "Brand Spoof + External Form",
    url: "http://paypal.com.secure-login-verify.test/webscr?session=x9f2k1l8z9&a=1&b=2",
    note: "TLD in subdomain, HTTP, credential keywords, external form post",
    html: `<html><head></head><body oncontextmenu="return false">
      <form action="https://collector-drop.test/steal"><img src="https://cdn-assets.test/btn.png"></form>
      <a href="#">Home</a><a href="https://paypal.com/help">Help</a><a href="javascript:void(0)">Terms</a>
      <iframe src="https://tracker-frame.test/x"></iframe>
    </body></html>`,
  },
  {
    label: "Raw IP + Mailto Harvest",
    url: "http://198.51.100.42/banking/confirm/account/login.html",
    note: "Raw IP host, unencrypted HTTP, mailto form harvest, missing title",
    html: `<html><head></head><body>
      <form action="mailto:drop@harvest.test"><img src="http://198.51.100.42/logo.png"></form>
      <a href="#">Support</a><a href="#">Privacy</a>
      <script>window.open("http://198.51.100.42/pop");</script>
    </body></html>`,
  },
  {
    label: "Cloned Brand + Abnormal Form",
    url: "http://secure-account-login.microsoft-verify.test/auth/confirm/webscr?session=9x4k2m8p1q&ref=mail",
    note: "Brand look-alike, unencrypted HTTP, abnormal '#' form, null links, status-bar spoof",
    html: `<html><head><link rel="icon" href="https://microsoft.com/favicon.ico"></head>
      <body oncontextmenu="return false" onmouseover="window.status='https://microsoft.com'">
      <form action="#"><img src="https://cdn-other.test/logo.png"></form>
      <a href="#">Sign in</a><a href="#">Help</a><a href="javascript:void(0)">Privacy</a>
      <iframe src="https://relay.test/frame"></iframe>
    </body></html>`,
  },
];

export const ADVERSARIAL_EXAMPLES = [
  { label: "PayPal Sign-In", url: "https://www.paypal.com/signin" },
  { label: "GitHub Login", url: "https://github.com/login" },
  { label: "Wikipedia", url: "https://www.wikipedia.org/" },
];

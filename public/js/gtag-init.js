// Google tag (gtag.js), loaded after window load so it never competes with the app.
// Lives in its own file instead of an inline <script> so the Content-Security-Policy in
// customHttp.yml needs no 'unsafe-inline' (or a hash that changes with every edit).
(function () {
  function loadGtag() {
    var script = document.createElement('script');
    script.src = 'https://www.googletagmanager.com/gtag/js?id=G-R2HHE9BR62';
    script.async = true;
    document.head.appendChild(script);

    window.dataLayer = window.dataLayer || [];
    function gtag() { window.dataLayer.push(arguments); }
    gtag('js', new Date());
    gtag('config', 'G-R2HHE9BR62');
  }

  if (document.readyState === 'complete') loadGtag();
  else window.addEventListener('load', loadGtag);
})();

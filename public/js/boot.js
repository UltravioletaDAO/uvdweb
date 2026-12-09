// Page bootstrap for public/index.html: hides the initial spinner and registers the service
// worker. Lives in its own file instead of an inline <script> so the Content-Security-Policy
// in customHttp.yml needs no 'unsafe-inline'.
(function () {
  function hideLoader() {
    setTimeout(function () {
      var loader = document.getElementById('initial-loader');
      if (loader) loader.style.display = 'none';
    }, 100);
  }

  function registerServiceWorker() {
    // Offline support is optional: a failed registration must not surface as an unhandled rejection.
    navigator.serviceWorker.register('/service-worker.js').catch(function () {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hideLoader);
  else hideLoader();

  if ('serviceWorker' in navigator) {
    if (document.readyState === 'complete') registerServiceWorker();
    else window.addEventListener('load', registerServiceWorker);
  }
})();

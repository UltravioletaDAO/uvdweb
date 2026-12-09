// Behaviour of public/offline.html (the service worker's offline fallback): retry button and
// automatic reload when the connection comes back. Lives in its own file instead of inline
// script/onclick so the Content-Security-Policy needs no 'unsafe-inline'. The service worker
// precaches it next to offline.html, so it is available without a connection.
(function () {
  function reload() {
    window.location.reload();
  }

  var retry = document.getElementById('retry-button');
  if (retry) retry.addEventListener('click', reload);

  // Check connection status periodically
  setInterval(function () {
    if (navigator.onLine) reload();
  }, 5000);

  // Listen for online event
  window.addEventListener('online', reload);
})();

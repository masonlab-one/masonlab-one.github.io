// Adds a "View full screen" button to every rendered Mermaid diagram. Diagrams render after load, so watch for them.
(() => {
  const add = (pre) => {
    if (pre.dataset.mlZoom || !pre.querySelector('svg')) return;
    pre.dataset.mlZoom = '1';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ml-diagram-open';
    button.textContent = 'View full screen';
    button.addEventListener('click', () => {
      const dialog = document.createElement('dialog');
      dialog.className = 'ml-diagram-dialog';
      dialog.innerHTML = '<form method="dialog"><button class="ml-diagram-open" autofocus>Close</button></form><div class="ml-diagram-body"></div>';
      const svg = pre.querySelector('svg').cloneNode(true);
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      dialog.querySelector('.ml-diagram-body').append(svg);
      dialog.addEventListener('close', () => dialog.remove());
      dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
      document.body.append(dialog);
      dialog.showModal();
    });
    pre.before(button);
  };
  const scan = () => document.querySelectorAll('pre.mermaid').forEach(add);
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', scan);
})();

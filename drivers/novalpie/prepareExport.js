(() => {
  if (!({{onBook}})) return;
  const create = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  const click = HTMLAnchorElement.prototype.click;
  let candidate;
  const job = {id: {{id}}};
  const createEpub = function(blob) {
    const url = create.call(this, blob);
    if (blob instanceof Blob && blob.type === 'application/epub+zip')
      candidate = {url, blob};
    return url;
  };
  const revokeEpub = function(url) {
    if (candidate?.url === url) candidate = undefined;
    return revoke.call(this, url);
  };
  const downloadEpub = function() {
    if ({{onExport}} && candidate?.url === this.href &&
        /[.]epub$/i.test(this.download)) {
      job.blob ??= candidate.blob;
      job.filename ??= this.download;
      return;
    }
    return click.call(this);
  };
  job.close = () => {
    job.observer?.disconnect();
    if (URL.createObjectURL === createEpub) URL.createObjectURL = create;
    if (URL.revokeObjectURL === revokeEpub) URL.revokeObjectURL = revoke;
    if (HTMLAnchorElement.prototype.click === downloadEpub)
      HTMLAnchorElement.prototype.click = click;
    delete window.__readingNovalPieExport;
  };
  URL.createObjectURL = createEpub;
  URL.revokeObjectURL = revokeEpub;
  HTMLAnchorElement.prototype.click = downloadEpub;
  window.__readingNovalPieExport = job;

  let opened = false;
  let selected = false;
  const text = element => element?.textContent.normalize('NFKC').trim() ?? '';
  // The official modal is teleported to the body, outside book content.
  const panel = () => [...document.body.querySelectorAll(':scope > .fixed > .modal-panel')]
    .find(element => text(element.querySelector('h3')) === '下载');
  const select = () => {
    if (!({{onExport}}) || selected) return;
    if (!opened) {
      const download = document.querySelector('button[title="下载 TXT / EPUB"]:not(:disabled)');
      if (!download) return;
      opened = true;
      download.click();
    }
    const label = [...(panel()?.querySelectorAll('button:not(:disabled) span') ?? [])]
      .find(span => text(span) === 'EPUB');
    if (label) {
      selected = true;
      job.observer.disconnect();
      label.closest('button').click();
    }
  };
  const number = value => {
    const match = value.match(/^[0-9]+/);
    return match ? Number(match[0]) : null;
  };
  job.quote = () => {
    if (!selected) return null;
    const dialog = panel();
    if (!dialog) return null;
    const total = [...dialog.querySelectorAll('span')].find(span => text(span) === '本次合计');
    const cost = number(text(total?.nextElementSibling));
    const rows = [...dialog.querySelectorAll('div')].filter(row => !row.firstElementChild);
    const balanceRow = rows.find(row => text(row).startsWith('当前积分:'));
    const minimumRow = rows.find(row => text(row).startsWith('需满足最低积分:'));
    const balance = number(text(balanceRow).split(':')[1]?.trim() ?? '');
    const minimum = number(text(minimumRow).split(':')[1]?.trim() ?? '') ?? 0;
    if (!Number.isSafeInteger(cost) || !Number.isSafeInteger(balance) ||
        !Number.isSafeInteger(minimum)) return null;
    const label = cost > 0 ? '支付' + cost + '积分并下载' : '开始下载';
    const button = [...dialog.querySelectorAll('button')]
      .find(button => text(button).replace(/\s+/g, '') === label);
    return button ? {
      balance, cost, minimum,
      available: !button.disabled && balance >= Math.max(cost, minimum), button
    } : null;
  };
  job.submit = expected => {
    const current = job.quote();
    if (job.submitted || !current?.available ||
        current.balance !== expected.balance || current.cost !== expected.cost ||
        current.minimum !== expected.minimum) return false;
    job.submitted = true;
    current.button.click();
    return true;
  };
  job.failure = () => job.submitted &&
    [...(panel()?.querySelectorAll('div') ?? [])].some(div =>
      !div.firstElementChild && text(div).startsWith('失败:'));
  job.observer = new MutationObserver(select);
  job.observer.observe(document.body, {childList:true, subtree:true, attributes:true});
  select();
})();

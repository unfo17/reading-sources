(() => {
  if (location.origin !== "{{origin}}" ||
      location.pathname !== {{path}} ||
      document.readyState === 'loading') return false;
  const article = document.querySelector('article.reader-content');
  if (!article) return false;
  const item = article.querySelector(':scope > .chapter-item[data-chapter-id="{{chapter}}"]');
  if (!item && article.querySelector(':scope > .chapter-item')) return false;
  const blocks = item ? [item.querySelector(':scope > .chapter-separator + div:not([class])')] :
    [...article.querySelectorAll(':scope > .page-container > .page-content, :scope > div:not([class])')];
  for (const block of blocks) {
    if (!block) continue;
    const notice = block.querySelector('.max-w-md > .text-red-600');
    const text = (notice?.innerText || block.innerText).trim();
    if (notice || text.startsWith('加载章节内容失败：'))
      return JSON.stringify({error:text});
  }
  const output = [];
  let line = '';
  const flush = () => {
    const text = line.trim();
    if (text) output.push(text);
    line = '';
  };
  const visit = node => {
    if (node.nodeType === Node.TEXT_NODE) {
      line += node.textContent.replace(/\s+/g, ' ');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE ||
        node.matches('script, style, template, [hidden], [aria-hidden="true"], .loading-placeholder, .error-placeholder')) return;
    if (node.tagName === 'IMG') {
      const src = node.currentSrc || node.src;
      if (src.startsWith('https://') && !src.includes('<!--image-->')) {
        flush();
        output.push('<!--image-->' + src + '<!--image-->');
      }
      return;
    }
    if (node.tagName === 'BR') {
      flush();
      return;
    }
    const block = node.matches('p, div, section, blockquote, li, h1, h2, h3, h4, h5, h6');
    if (block) flush();
    for (const child of node.childNodes) visit(child);
    if (block) flush();
  };
  for (const block of blocks) {
    if (!block) continue;
    visit(block);
    flush();
  }
  if (!output.length) return false;
  const heading = item
    ? item.querySelector(':scope > .chapter-separator > h2')?.textContent || item.dataset.chapterTitle
    : document.querySelector('.reader-status-bar .status-chapter, .reader-status-bar-scroll .status-chapter')
        ?.textContent.trim().match(/^.*?章-"(.*)"(?: \(\d+\/\d+\))?$/)?.[1];
  return JSON.stringify({
    heading: heading?.replace(/\s+/g, ' ').trim() || null,
    paragraphs: output
  });
})()

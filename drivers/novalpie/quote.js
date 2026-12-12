(() => {
  if (!({{onExport}})) return false;
  const current = window.__readingNovalPieExport.quote();
  if (!current) return document.querySelector('button[title="此书籍不允许下载"]')
    ? JSON.stringify({blocked:true}) : false;
  const {balance, cost, minimum, available} = current;
  return JSON.stringify({balance, cost, minimum, available});
})()

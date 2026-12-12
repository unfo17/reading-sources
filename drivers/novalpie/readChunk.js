(() => {
  if (!({{onExport}})) return;
  const job = window.__readingNovalPieExport;
  job.chunk = null;
  const reader = new FileReader();
  reader.onload = () => {
    job.chunk = JSON.stringify({offset:{{offset}},
      data:reader.result.split(',')[1]});
  };
  reader.readAsDataURL(job.blob.slice({{offset}}, {{end}}));
})();

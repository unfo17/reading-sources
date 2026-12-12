  (() => {
    if (!({{onExport}})) return false;
    const job = window.__readingNovalPieExport;
    return JSON.stringify(job.blob ? {name:job.filename,length:job.blob.size} :
      (job.failure() ? {failed:true} : null));
  })()

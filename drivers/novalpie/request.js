(async () => {
  if (location.origin !== "{{origin}}") return;
  window.__readingNovalPieRequest = {{id}};
  window.__readingNovalPieResponse = null;
  const finish = result => {
    if (window.__readingNovalPieRequest === {{id}})
      window.__readingNovalPieResponse = JSON.stringify(result);
  };
  const request = {{request}};
  const tokenKey = {{tokenKey}};
  const read = store => {
    try { return window[store].getItem(tokenKey); }
    catch (_) { return null; }
  };
  const readToken = () => {
    try {
      const cookie = document.cookie.split('; ').find(v => v.startsWith(tokenKey + '='));
      if (cookie) {
        try { return decodeURIComponent(cookie.slice(tokenKey.length + 1)); }
        catch (_) { return cookie.slice(tokenKey.length + 1); }
      }
    } catch (_) {}
    return read('localStorage') || read('sessionStorage');
  };
  const expiresSoon = token => {
    try {
      const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const info = JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')));
      return Number.isFinite(info.exp) && info.exp * 1000 < Date.now() + 90000;
    } catch (_) { return false; }
  };
  const deadline = Date.now() + request.deadline;
  let token = readToken();
  const call = async (address, method, body) => {
    const budget = Math.min(deadline - Date.now(),
      address === request.address ? request.timeout : 5000);
    if (budget <= 0) return {status:0};
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), budget);
    try {
      const headers = {Accept:'application/json'};
      if (token) headers.Authorization = 'Bearer ' + token;
      if (body || method === 'POST') headers['Content-Type'] = 'application/json';
      const response = await fetch(address, {
        method, credentials:'same-origin', redirect:'manual', headers,
        signal:abort.signal, ...(body ? {body:JSON.stringify(body)} : {})
      });
      if (response.type === 'opaqueredirect') return {status:302};
      if (response.headers.get('cf-mitigated') === 'challenge')
        return {status:403, challenge:true};
      const json = response.headers.get('Content-Type')?.toLowerCase().includes('json');
      if (response.ok && response.status !== 204 && !json) return {status:0};
      const data = json ? await response.json() : null;
      return {status:response.status, data};
    } catch (_) {
      return {status:0};
    } finally {
      clearTimeout(timer);
    }
  };
  let renewal;
  const renew = async () => {
    renewal = await call({{refresh}}, 'POST');
    if (renewal.status < 200 || renewal.status >= 300 || renewal.data?.success === false) return false;
    const next = renewal.data?.token ?? renewal.data?.data?.token;
    if (typeof next === 'string' && next.length) {
      const preferred = !read('localStorage') && read('sessionStorage') ? 'sessionStorage' : 'localStorage';
      for (const store of [preferred, 'sessionStorage']) {
        try {
          window[store].setItem(tokenKey, next);
          document.cookie = tokenKey + '=; path=/; max-age=0; SameSite=Lax; Secure';
          break;
        } catch (_) {}
      }
      token = next;
      return true;
    }
    token = readToken();
    return true;
  };
  const retryable = status => [0, 408, 500, 502, 503, 504].includes(status);
  try {
    const canRenew = Boolean(token) && request.method !== 'DELETE';
    if (canRenew && expiresSoon(token)) await renew();
    const send = () => call(request.address, request.method, request.body);
    let result = await send();
    if (request.method === 'GET' && retryable(result.status)) {
      await new Promise(resolve => setTimeout(resolve, 350));
      result = await send();
    }
    if (result.status === 401 && canRenew && !renewal && await renew()) result = await send();
    if (result.status === 401 && request.method !== 'DELETE') {
      if (renewal && (retryable(renewal.status) || renewal.status === 429 || renewal.challenge)) {
        result = renewal;
      } else {
        // An endpoint can reject access without invalidating the account.
        const profile = request.address === {{profile}}
            ? result : await call({{profile}}, 'GET');
        result.signedOut = profile.status === 401;
      }
    }
    if (renewal?.status >= 200 && renewal?.status < 300) result.renewed = true;
    finish(result);
  } catch (_) {
    finish({status:0});
  }
})();

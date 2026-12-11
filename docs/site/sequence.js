// The OAuth sequence diagram of the landing page. The page has the success path as static HTML,
// so a reader with no JavaScript sees it. This script adds the scenarios and the step controls.
// Each step follows packages/server/src/handler.ts and packages/core/src/biscuit.ts.

export const LANES = ['browser', 'app', 'service']

const step = (from, to, label, title, detail, error) => ({
  from,
  to,
  label,
  title,
  detail,
  ...(error ? { error } : {}),
})

const AFTER =
  'With <code>afterConnect</code> set, the browser goes there with the error code only. ' +
  'Without it, the answer is a problem JSON. The message of the service stays on the server.'

const S = {
  click: step(
    'browser',
    'app',
    'POST /start',
    'The person clicks Connect',
    '<code>&lt;BiscuitConnect&gt;</code> calls <code>POST /connections/:connector/start</code>. ' +
      '<code>canManageConnections</code> and <code>canSetConnectionSettings</code> check the caller.',
  ),
  sign: step(
    'app',
    'app',
    'Sign the state',
    'The app signs a state',
    'The state is signed with HMAC-SHA256 and expires after 10 minutes. It holds a one-time ' +
      'nonce. With PKCE, it also holds the verifier, encrypted with AES-256-GCM.',
  ),
  url: step(
    'app',
    'browser',
    '{ url } and a cookie',
    'The app answers with the URL',
    'The answer has the URL of the service. An <code>HttpOnly</code>, <code>SameSite=Lax</code> ' +
      'cookie binds the flow to this browser.',
  ),
  authorize: step(
    'browser',
    'service',
    'GET /authorize',
    'The browser goes to the service',
    'The URL has <code>client_id</code>, <code>redirect_uri</code>, <code>scope</code> and ' +
      '<code>state</code>. With PKCE, it also has <code>code_challenge</code> (S256).',
  ),
  grant: step(
    'service',
    'service',
    'Sign in and grant',
    'The person grants access',
    'The person signs in to the service and grants the scopes. Biscuit does not see this page.',
  ),
  back: step(
    'service',
    'browser',
    'Redirect: code, state',
    'The service sends the browser back',
    'The browser goes to the redirect URI of the connector, with a code and the same state.',
  ),
  callback: step(
    'browser',
    'app',
    'GET /callback',
    'The browser opens the callback',
    'The browser opens <code>GET /connections/:connector/callback</code> and sends the cookie.',
  ),
  check: step(
    'app',
    'app',
    'Check the callback',
    'The app checks the callback',
    'The cookie must match the state. The app clears the cookie. The signature and the expiry ' +
      'must be valid, and the state must be for this connector. The nonce must be new.',
  ),
  exchange: step(
    'app',
    'service',
    'POST /token: code',
    'The app exchanges the code',
    'The app sends the code to the token URL, server to server. With PKCE, it also sends the ' +
      'verifier. The browser never sees the token.',
  ),
  tokens: step(
    'service',
    'app',
    'Access and refresh token',
    'The service gives the tokens',
    'The service answers with the tokens. The connector finds the account of the person.',
  ),
  save: step(
    'app',
    'app',
    'Seal and save',
    'The app saves the connection',
    'The store seals the credentials with AES-256-GCM. A connector that syncs starts in the ' +
      '<code>backfill</code> state, and the worker fills the mirror.',
  ),
  done: step(
    'app',
    'browser',
    '303 ?connection=…',
    'The browser comes back',
    'With <code>afterConnect</code> set, the browser goes there with the id of the connection. ' +
      'Without it, the answer is JSON.',
  ),
}

const fail = code =>
  step('app', 'browser', `303 ?error=${code}`, 'The browser gets the error', AFTER, code)

export const SCENARIOS = {
  success: {
    name: 'Success',
    steps: [
      S.click,
      S.sign,
      S.url,
      S.authorize,
      S.grant,
      S.back,
      S.callback,
      S.check,
      S.exchange,
      S.tokens,
      S.save,
      S.done,
    ],
  },
  'wrong-browser': {
    name: 'A different browser',
    steps: [
      S.click,
      S.sign,
      S.url,
      S.authorize,
      S.grant,
      S.back,
      step(
        'browser',
        'app',
        'GET /callback, no cookie',
        'A different browser opens the callback',
        'The link opens in a browser that did not start the flow. It has no cookie for this flow.',
      ),
      step(
        'app',
        'app',
        'The cookie does not match',
        'The app stops',
        'The cookie check runs before all other checks. The app uses no state and asks for no token.',
      ),
      fail('session_mismatch'),
    ],
  },
  'bad-state': {
    name: 'A bad state',
    steps: [
      S.click,
      S.sign,
      S.url,
      S.authorize,
      S.grant,
      S.back,
      S.callback,
      step(
        'app',
        'app',
        'The state is not valid',
        'The state check fails',
        'The signature does not match, the state expired, the state is for a different connector, ' +
          'or the state was used before.',
      ),
      fail('invalid_input'),
    ],
  },
  refused: {
    name: 'The person says no',
    steps: [
      S.click,
      S.sign,
      S.url,
      S.authorize,
      step(
        'service',
        'service',
        'The person says no',
        'The person does not grant access',
        'The person clicks Cancel or Deny on the page of the service.',
      ),
      step(
        'service',
        'browser',
        'Redirect: error, state',
        'The service sends the browser back',
        'The browser goes to the redirect URI with <code>error=access_denied</code> and the same ' +
          'state. There is no code.',
      ),
      S.callback,
      step(
        'app',
        'app',
        'The service said no',
        'The app reads the error',
        'The cookie and the state are valid. The callback has an error from the service, so the ' +
          'app asks for no token.',
      ),
      fail('refused'),
    ],
  },
  upstream: {
    name: 'The exchange fails',
    steps: [
      S.click,
      S.sign,
      S.url,
      S.authorize,
      S.grant,
      S.back,
      S.callback,
      S.check,
      S.exchange,
      step(
        'service',
        'app',
        'Token error',
        'The service refuses the code',
        'For example, the code expired or the client secret is wrong.',
      ),
      fail('upstream'),
    ],
  },
}

/** Keeps a step index inside a scenario of `length` steps. */
export function clampStep(length, index) {
  return Math.min(Math.max(index, 0), length - 1)
}

const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The `<li>` elements of the diagram. The page has this markup for the success path. */
export function renderSteps(steps) {
  return steps
    .map((item, index) => {
      const span = Math.abs(LANES.indexOf(item.to) - LANES.indexOf(item.from)) + 1
      const direction =
        item.from === item.to
          ? 'self'
          : LANES.indexOf(item.to) > LANES.indexOf(item.from)
            ? 'right'
            : 'left'
      const error = item.error ? ' seq-error' : ''
      return `<li class="seq-step from-${item.from} to-${item.to} span-${span} dir-${direction}${error}">
  <span class="seq-label"><span class="seq-n">${index + 1}</span> ${escape(item.label)}</span>
  <p class="seq-detail"><strong>${escape(item.title)}.</strong> ${item.detail}</p>
</li>`
    })
    .join('\n')
}

// The controls: a scenario for each failure, Back and Next, and a panel with the text of a step.
function mount(root) {
  const list = root.querySelector('.seq')
  const panel = root.querySelector('.seq-panel')
  const count = root.querySelector('[data-seq-count]')
  const back = root.querySelector('[data-seq-back]')
  const next = root.querySelector('[data-seq-next]')
  const pick = [...root.querySelectorAll('[data-seq-scenario]')]
  let scenario = 'success'
  let index = 0

  const draw = () => {
    const steps = SCENARIOS[scenario].steps
    index = clampStep(steps.length, index)
    list.querySelectorAll('.seq-step').forEach((item, at) => {
      item.classList.toggle('seq-past', at < index)
      item.classList.toggle('seq-future', at > index)
      if (at === index) item.setAttribute('aria-current', 'step')
      else item.removeAttribute('aria-current')
    })
    const item = steps[index]
    panel.innerHTML =
      `<p class="seq-panel-step">Step ${index + 1} of ${steps.length}</p>` +
      `<h3>${escape(item.title)}</h3><p>${item.detail}</p>` +
      (item.error ? `<p class="seq-code">Error code: <code>${item.error}</code></p>` : '')
    count.textContent = `${index + 1} / ${steps.length}`
    back.disabled = index === 0
    next.disabled = index === steps.length - 1
    for (const button of pick) {
      button.setAttribute('aria-pressed', String(button.dataset.seqScenario === scenario))
    }
  }

  const load = () => {
    list.innerHTML = renderSteps(SCENARIOS[scenario].steps)
    list.querySelectorAll('.seq-step').forEach((item, at) => {
      const hit = document.createElement('button')
      hit.type = 'button'
      hit.className = 'seq-hit'
      hit.setAttribute('aria-label', `Step ${at + 1}: ${SCENARIOS[scenario].steps[at].title}`)
      hit.addEventListener('click', () => {
        index = at
        draw()
      })
      item.prepend(hit)
    })
    draw()
  }

  back.addEventListener('click', () => {
    index -= 1
    draw()
  })
  next.addEventListener('click', () => {
    index += 1
    draw()
  })
  for (const button of pick) {
    button.addEventListener('click', () => {
      scenario = button.dataset.seqScenario
      // A failure starts where it leaves the success path.
      const steps = SCENARIOS[scenario].steps
      const split = steps.findIndex((item, at) => item !== SCENARIOS.success.steps[at])
      index = scenario === 'success' ? 0 : Math.max(split, 0)
      load()
    })
  }
  root.classList.add('seq-live')
  load()
}

if (typeof document !== 'undefined') {
  for (const root of document.querySelectorAll('[data-seq]')) mount(root)
}

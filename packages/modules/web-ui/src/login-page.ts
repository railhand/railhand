import type { AuthFormField } from '@railhand/core-api';

/** Escapes text for HTML. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function shell(title: string, extraHead: string, body: string): string {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    '<link rel="icon" href="/favicon.ico" sizes="32x32">',
    '<link rel="icon" href="/static/img/icon.svg" type="image/svg+xml">',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
    '<link rel="manifest" href="/manifest.webmanifest">',
    '<link rel="stylesheet" href="/static/css/app.css">',
    extraHead,
    '</head>',
    `<body class="login-body"><main class="card login-card">${body}</main></body>`,
    '</html>',
    '',
  ].join('\n');
}

/**
 * The login form of a provider with kind `form`. All texts are escaped.
 * The server sends `Referrer-Policy: no-referrer`, and under this policy a browser sends `Origin: null` with a form POST,
 * which `POST /login` refuses. So this page alone uses `same-origin`. Do not add it to a page whose URL has a login code.
 */
export function loginFormPage(fields: AuthFormField[], error?: string): string {
  const rows = fields
    .map((field) => {
      const name = escapeHtml(field.name);
      const type = field.type === 'password' ? 'password' : 'text';
      const autocomplete = field.type === 'password' ? 'current-password' : 'username';
      return `<label for="f-${name}">${escapeHtml(field.label)}</label><input id="f-${name}" name="${name}" type="${type}" autocomplete="${autocomplete}" required>`;
    })
    .join('\n');
  const problem = error === undefined ? '' : `<p class="error" role="alert">${escapeHtml(error)}</p>`;
  return shell('Sign in', '<meta name="referrer" content="same-origin">', `<h1>Sign in</h1>${problem}<form method="post" action="/login">${rows}<button class="primary" type="submit">Sign in</button></form>`);
}

/** A page with a plain message and a link to start again. */
export function messagePage(title: string, message: string): string {
  return shell(title, '', `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><p><a href="/login">Sign in again</a></p>`);
}

/**
 * The page after a login that came back from another site. A `Strict` cookie is not sent with a redirect that another site started,
 * so the page moves the browser to `/` itself with a meta refresh. This needs no script.
 */
export function continuePage(): string {
  return shell('Signed in', '<meta http-equiv="refresh" content="0; url=/">', '<h1>Signed in</h1><p><a href="/">Continue</a></p>');
}

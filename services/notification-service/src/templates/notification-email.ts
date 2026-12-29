export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export function renderNotificationEmail(input: {
  recipientName: string;
  title: string;
  body: string;
}): RenderedEmail {
  const safeName = escapeHtml(input.recipientName);
  const safeTitle = escapeHtml(input.title);
  const safeBody = escapeHtml(input.body);

  return {
    subject: input.title.replace(/[\r\n]+/g, ' ').slice(0, 150),
    text: `Hello ${input.recipientName},\n\n${input.body}\n\n— Photo Gallery System`,
    html: [
      '<!DOCTYPE html>',
      '<html lang="en">',
      '<body style="font-family: sans-serif; color: #1f2937; line-height: 1.5;">',
      `  <h2 style="margin-bottom: 12px;">${safeTitle}</h2>`,
      `  <p>Hello ${safeName},</p>`,
      `  <p>${safeBody}</p>`,
      '  <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />',
      '  <p style="font-size: 12px; color: #6b7280;">Photo Gallery System (local notification)</p>',
      '</body>',
      '</html>',
    ].join('\n'),
  };
}

jest.mock('../src/app/utils/mailSender', () => ({
  sendEmail: jest.fn().mockResolvedValue(undefined),
}));

import request from 'supertest';
import app from '../src/app';
import { sendEmail } from '../src/app/utils/mailSender';
import { escapeHtml } from '../src/app/utils/escapeHtml';

const sent = sendEmail as jest.Mock;

describe('POST /contactUs', () => {
  afterEach(() => sent.mockClear());

  it('escapes every field in the admin email and keeps the subject on one line', async () => {
    await request(app)
      .post('/api/v1/contactUs')
      .send({
        name: 'Eve\r\nBcc: victim@example.com <img src=x onerror=alert(1)>',
        companyName: '<b>ACME</b>',
        email: 'eve@example.com',
        phone: '+370 600 00000',
        message: '<a href="https://phish.example">Click</a> & "quotes"',
      })
      .expect(200);

    const [, subject, html] = sent.mock.calls[0];
    expect(subject).not.toMatch(/[\r\n]/);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<a href');
    expect(html).not.toContain('<b>ACME');
    expect(html).toContain('&lt;a href=&quot;https://phish.example&quot;&gt;Click&lt;/a&gt; &amp; &quot;quotes&quot;');
  });

  it('validates the form', async () => {
    const res = await request(app)
      .post('/api/v1/contactUs')
      .send({ name: '', email: 'not-an-email', phone: '1', message: '' })
      .expect(400);
    expect(res.body.errorSources.map((e: { path: string }) => e.path)).toEqual(
      expect.arrayContaining(['name', 'email', 'phone', 'message']),
    );
    expect(sent).not.toHaveBeenCalled();
  });
});

describe('escapeHtml', () => {
  it('escapes the five HTML-significant characters', () => {
    expect(escapeHtml(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&#39;');
    expect(escapeHtml(undefined)).toBe('');
  });
});

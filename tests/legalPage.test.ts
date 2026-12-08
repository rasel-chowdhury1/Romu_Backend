import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db';
import app from '../src/app';
import { settingsService } from '../src/app/modules/setting/settting.service';
import { renderLegalMarkdown } from '../src/app/modules/setting/legal.render';

beforeAll(connectTestDb);
afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('public legal pages (/legal/:type[/lt])', () => {
  it('serves English at /legal/privacy with the last-updated date and a strict CSP', async () => {
    await settingsService.updateSettingsByKey('privacyPolicy', '## Your data\n\nWe keep **little**.', 'en');
    const res = await request(app).get('/legal/privacy').expect(200);

    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['content-security-policy']).not.toContain('script-src');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.text).toContain('<html lang="en">');
    expect(res.text).toContain('<h1>Privacy policy</h1>');
    expect(res.text).toContain('<h2>Your data</h2>');
    expect(res.text).toContain('<strong>little</strong>');
    expect(res.text).toMatch(/Last updated: <time datetime="[^"]+">\d{1,2} \w+ \d{4}<\/time>/);
    expect(res.text).toContain('href="/legal/privacy/lt"');
  });

  it('serves Lithuanian at /legal/terms/lt, and falls back to English with a note', async () => {
    await settingsService.updateSettingsByKey('termsAndConditions', 'Terms EN', 'en');
    const fallback = await request(app).get('/legal/terms/lt').expect(200);
    expect(fallback.text).toContain('<html lang="lt">');
    expect(fallback.text).toContain('lietuvių kalba dar neparengtas');
    expect(fallback.text).toContain('<div lang="en">');
    expect(fallback.text).toContain('Terms EN');

    await settingsService.updateSettingsByKey('termsAndConditions', 'Sąlygos LT', 'lt');
    const lt = await request(app).get('/legal/terms/lt').expect(200);
    expect(lt.text).toContain('<h1>Naudojimosi sąlygos</h1>');
    expect(lt.text).toContain('Atnaujinta:');
    expect(lt.text).toContain('Sąlygos LT');
    expect(lt.text).not.toContain('neparengtas');
    expect(lt.text).toContain('href="/legal/terms"');
  });

  it('is a 404 page before publishing and for unknown types or languages', async () => {
    const unpublished = await request(app).get('/legal/terms').expect(404);
    expect(unpublished.text).toContain('has not been published yet');
    expect(unpublished.headers['content-security-policy']).toContain("default-src 'none'");

    await settingsService.updateSettingsByKey('privacyPolicy', 'P', 'en');
    await request(app).get('/legal/cookies').expect(404);
    await request(app).get('/legal/privacy/de').expect(404);
    await request(app).get('/legal/privacy/en').expect(404); // English is /legal/privacy
  });

  it('never runs HTML or script from the Markdown', async () => {
    const evil = [
      '# Title',
      '<script>alert(1)</script>',
      'x <img src=x onerror=alert(1)> y',
      '[a](javascript:alert(1)) [b](JaVaScRiPt:alert(2)) [c](data:text/html,hi)',
      '<a href="javascript:alert(3)">raw</a>',
      '![pic](https://example.com/p.png)',
      '[ok](https://romu.app) [mail](mailto:privacy@romu.app)',
    ].join('\n\n');
    await settingsService.updateSettingsByKey('privacyPolicy', evil, 'en');
    const { text } = await request(app).get('/legal/privacy').expect(200);

    expect(text).not.toMatch(/<script/i);
    expect(text).not.toMatch(/<img/i);
    // Every real link points to https:, mailto: or the other language (escaped text may mention others).
    expect(text).not.toMatch(/<a\s[^>]*href="(?!https:|mailto:|\/legal\/)/i);
    expect(text).toContain('&lt;a href="javascript:alert(3)"&gt;raw&lt;/a&gt;');
    expect(text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(text).toContain('<a href="https://romu.app" rel="noopener noreferrer nofollow">ok</a>');
    expect(text).toContain('<a href="mailto:privacy@romu.app" rel="noopener noreferrer nofollow">mail</a>');
  });
});

describe('renderLegalMarkdown', () => {
  it('keeps lists, emphasis and headings; drops unsafe links and images', () => {
    const html = renderLegalMarkdown('### H\n\n- *a*\n- b\n\n[x](javascript:alert(1)) ![alt](https://x/y.png)');
    expect(html).toContain('<h3>H</h3>');
    expect(html).toContain('<li><em>a</em></li>');
    expect(html).toContain('<a>x</a>');
    expect(html).toContain('alt');
    expect(html).not.toContain('<img');
  });
});

import { describe, expect, it } from 'vitest';
import { cmsId, editorUrl, extractItem, isStaticPage, itemSummary, pageSummary, validItemId, type Item } from '../src/webflow/content.js';
import { protect, restore, RichText } from '../src/webflow/rich-text.js';
import { cms, COLLECTION_BLOG, PAGE_ABOUT, POST_STORY, seed } from './standin/seed.js';

/** "Translates" every segment by upper-casing its text (outside tags). */
const shout = (html: string) =>
  html
    .replace(/>([^<]+)</g, (_m, text: string) => `>${text.toUpperCase()}<`)
    .replace(/^([^<]+)/, (text) => text.toUpperCase())
    .replace(/>([^<>]+)$/, (_m, text: string) => `>${text.toUpperCase()}`);

const data = seed();
const aboutDraft = (): Item => {
  const about = data.pages.find((p) => p.page.id === PAGE_ABOUT)!;
  return { ...about.page, nodes: structuredClone(about.nodes) };
};

describe('rich text', () => {
  it('sends one segment per paragraph, with formatting and links inline', () => {
    const doc = new RichText('<h2>Our story</h2><p>We make <strong>bean-to-bar</strong> chocolate. <a href="https://x.test">Visit us</a>.</p><ul><li>One</li><li>Two</li></ul>');
    expect(doc.segments.map((s) => s.html)).toEqual([
      'Our story',
      'We make <strong>bean-to-bar</strong> chocolate. <a href="https://x.test">Visit us</a>.',
      'One',
      'Two',
    ]);
  });

  it('protects template tokens and refuses a translation that lost one', () => {
    const { html, tags } = protect('Hi {{ contact.firstname }}, {% if contact.city %}see you{% endif %} <a href="{{ link }}">here</a>');
    expect(html).toBe(
      'Hi <span data-hs="0" translate="no">{{ contact.firstname }}</span>, <span data-hs="1" translate="no">{% if contact.city %}</span>see you<span data-hs="2" translate="no">{% endif %}</span> <a href="{{ link }}">here</a>',
    );
    expect(tags).toEqual(['{{ contact.firstname }}', '{% if contact.city %}', '{% endif %}']);
    expect(restore(html, tags)).toContain('{{ contact.firstname }}');
    expect(() => restore('Hallo, <span data-hs="1"></span>bis bald<span data-hs="2"></span>', tags)).toThrow(/2 of 3 protected tokens/);
    expect(() => restore('<span data-hs="0"></span><span data-hs="0"></span><span data-hs="1"></span><span data-hs="2"></span>', tags)).toThrow();
    // Only the number counts: an empty placeholder (an older export file) or a changed text inside still works.
    expect(restore('Hallo <span data-hs="0"></span>, <span data-hs="1">{% if %}</span>bis bald<span data-hs="2" translate="no">x</span>', tags)).toBe(
      'Hallo {{ contact.firstname }}, {% if contact.city %}bis bald{% endif %}',
    );
  });

  it('puts back a space the original had next to a token', () => {
    const { html, tags } = protect('Hi {{ contact.firstname }}, welcome to {{ company.name }} today');
    // Seen on a real account: the AI glued the token to the word before it.
    expect(restore('Hallo<span data-hs="0" translate="no">x</span>, willkommen bei<span data-hs="1"></span>heute', tags, html)).toBe(
      'Hallo {{ contact.firstname }}, willkommen bei {{ company.name }} heute',
    );
    // Punctuation and spaces that are there stay as they are; no space is added where the original had none.
    expect(restore('Hallo <span data-hs="0"></span>, bei <span data-hs="1"></span>.', tags, html)).toBe('Hallo {{ contact.firstname }}, bei {{ company.name }}.');
    const glued = protect('{{ contact.firstname }}s order');
    expect(restore('Bestellung von<span data-hs="0"></span>s', glued.tags, glued.html)).toBe('Bestellung von{{ contact.firstname }}s');
  });

  it('translates alt texts and leaves code, styles and notranslate alone', () => {
    const doc = new RichText('<p>Look <img src="a.png" alt="A bar"></p><pre><code>{{ x }}</code></pre><p class="notranslate">Brand</p><style>p{}</style>');
    expect(doc.segments.map((s) => s.html)).toEqual(['Look <img src="a.png" alt="A bar" data-st-a="0">', 'A bar']);
    const out = doc.apply(new Map([[0, 'SCHAU <img src="a.png" alt="A bar" data-st-a="0">'], [1, 'Eine Tafel']]));
    expect(out).toBe('<p>SCHAU <img src="a.png" alt="Eine Tafel"></p><pre><code>{{ x }}</code></pre><p class="notranslate">Brand</p><style>p{}</style>');
  });
});

describe('Webflow rich text', () => {
  it('leaves custom code embeds and components in rich text alone', () => {
    const doc = new RichText('<p>Hello</p><div class="w-embed"><p>Embedded text</p></div><wf-component data-id="x"><p>Inside</p></wf-component><div data-rt-embed-type="true"><p>Video</p></div>');
    expect(doc.segments.map((s) => s.html)).toEqual(['Hello']);
  });

  it('keeps data-w-id attributes on inline tags and the element structure', () => {
    const doc = new RichText('<p>Visit <a href="/x" data-w-id="abc">us</a></p>');
    expect(doc.segments.map((s) => s.html)).toEqual(['Visit <a href="/x" data-w-id="abc">us</a>']);
    expect(doc.apply(new Map([[0, 'Besuchen Sie <a href="/x" data-w-id="abc">uns</a>']]))).toBe('<p>Besuchen Sie <a href="/x" data-w-id="abc">uns</a></p>');
  });
});

describe('pages', () => {
  it('collects the title, SEO texts, text nodes and component overrides, not images or numbers', () => {
    const { extraction } = extractItem('page', aboutDraft());
    expect(extraction.keys).toEqual([
      'title',
      'seo.title',
      'seo.description',
      expect.stringMatching(/^dom\..*\.0$/),
      expect.stringMatching(/^dom\..*\.0$/),
      'dom.a245c12d-995b-55ee-5ec7-000000000005.990900000000000000000001',
      expect.stringMatching(/^dom\..*\.0$/),
    ]);
    // Open Graph texts copied from the SEO texts aren't sent (Webflow copies them).
    expect(extraction.segments.map((s) => s.html)).not.toContain('Made in Bern since 1932 ');
    expect(extraction.segments.map((s) => s.html)).toContain('Taste our <em>dark chocolate</em> today.');
    // The image node and the text node with only "1932" have nothing to translate.
    expect(extraction.segments.some((s) => s.html.includes('1932</span>'))).toBe(false);
  });

  it('writes the nodes with the same tags and the metadata, only what was translated', () => {
    const { extraction, fields } = extractItem('page', aboutDraft());
    extraction.apply(extraction.segments.map((s) => shout(s.html)));
    const out = fields() as { nodes: Record<string, unknown>[]; meta: Record<string, unknown> };
    expect(out.meta).toEqual({
      title: 'ABOUT US',
      seo: { title: 'ABOUT SWISS CHOCOLATE CO.', description: 'FAMILY-RUN CHOCOLATE MAKERS IN BERN SINCE 1932.' },
    });
    expect(out.nodes[0]).toEqual({ nodeId: 'a245c12d-995b-55ee-5ec7-000000000001', text: '<h1>OUR STORY</h1>' });
    expect(String(out.nodes[1].text)).toMatch(/^<p>WE MAKE <strong>BEAN-TO-BAR<\/strong>/);
    expect(out.nodes[2]).toEqual({
      nodeId: 'a245c12d-995b-55ee-5ec7-000000000005',
      propertyOverrides: [
        { propertyId: expect.any(String), text: 'MADE IN BERN SINCE 1932' },
        { propertyId: expect.any(String), text: '<div><p>TASTE OUR <em>DARK CHOCOLATE</em> TODAY.</p></div>' },
      ],
    });
    expect(out.nodes).toHaveLength(3);
  });

  it('skips texts an import doesn\'t bring', () => {
    const { extraction, fields } = extractItem('page', aboutDraft());
    extraction.apply(extraction.segments.map((s, i) => (i === 0 ? 'Über uns' : undefined)));
    const out = fields() as { nodes: unknown[]; meta: Record<string, unknown> };
    expect(out).toEqual({ nodes: [], meta: { title: 'Über uns' } });
  });

  it('translates form fields: placeholders, choices and button texts', () => {
    const contact = data.pages.find((p) => p.page.slug === 'contact')!;
    const { extraction, fields } = extractItem('page', { ...contact.page, nodes: contact.nodes });
    extraction.apply(extraction.segments.map((s) => shout(s.html)));
    const nodes = (fields() as { nodes: Record<string, unknown>[] }).nodes;
    expect(nodes).toContainEqual({ nodeId: expect.any(String), placeholder: 'YOUR EMAIL ADDRESS' });
    expect(nodes).toContainEqual({ nodeId: expect.any(String), choices: [{ value: 'order', text: 'AN ORDER' }, { value: 'visit', text: 'A VISIT' }] });
    expect(nodes).toContainEqual({ nodeId: expect.any(String), value: 'SEND', waitingText: 'PLEASE WAIT…' });
  });

  it('lists static pages only', () => {
    expect(data.pages.filter((p) => isStaticPage(p.page)).map((p) => p.page.slug)).toEqual(['about-us', '', 'contact']);
    expect(pageSummary(data.pages[0].page as Item)).toMatchObject({ name: 'About us', slug: 'about-us', state: 'published' });
  });
});

describe('components', () => {
  it('translates the definition and the property defaults, alt texts as plain text', () => {
    const cta = data.components.find((c) => c.component.name === 'CTA banner')!;
    const { extraction, fields } = extractItem('component', { id: cta.component.id, nodes: cta.nodes, properties: cta.properties });
    expect(extraction.segments.map((s) => s.html)).toEqual(['Order now', 'Fresh from our workshop', 'Free delivery in Switzerland.', 'A bar of dark chocolate']);
    extraction.apply(extraction.segments.map((s) => shout(s.html)));
    const out = fields() as { nodes: Record<string, unknown>[]; properties: Record<string, unknown>[] };
    expect(out.nodes).toEqual([{ nodeId: expect.any(String), text: '<div>ORDER NOW</div>' }]);
    expect(out.properties.map((p) => p.text)).toEqual(['FRESH FROM OUR WORKSHOP', '<div><p>FREE DELIVERY IN SWITZERLAND.</p></div>', 'A BAR OF DARK CHOCOLATE']);
  });
});

describe('CMS items', () => {
  const blog = data.collections[0];
  const story = blog.items[0];
  const draft = (): Item => ({ id: cms(COLLECTION_BLOG, POST_STORY), collectionId: COLLECTION_BLOG, itemId: POST_STORY, fieldData: structuredClone(story.fieldData), fields: blog.collection.fields });

  it('translates PlainText and RichText fields, not the slug, images, switches or options', () => {
    const { extraction } = extractItem('cms-item', draft());
    expect(new Set(extraction.keys.map((k) => k.split('.')[1]))).toEqual(new Set(['name', 'post-body', 'post-summary']));
    expect(extraction.segments.map((s) => s.html)).toEqual([
      'The story of our pralines',
      'Since 1932',
      'Every praline is filled by hand. <a href="/contact">Ask us</a> about workshops.',
      'Fresh pralines',
      'Pralines on a tray',
      'How our pralines are made.',
    ]);
  });

  it('writes the translated fields only; the embed stays untouched', () => {
    const { extraction, fields } = extractItem('cms-item', draft());
    extraction.apply(extraction.segments.map((s) => shout(s.html)));
    const fieldData = (fields() as { fieldData: Record<string, string> }).fieldData;
    expect(Object.keys(fieldData).sort()).toEqual(['name', 'post-body', 'post-summary']);
    expect(fieldData['post-body']).toContain('<img src="https://cdn.example/praline.jpg" alt="PRALINES ON A TRAY">');
    expect(fieldData['post-body']).toContain('<div class="w-embed"><script>track()</script></div>');
  });

  it('names items by collection and ID', () => {
    expect(itemSummary({ id: COLLECTION_BLOG, displayName: String(blog.collection.displayName) }, story as Item)).toMatchObject({ id: `${COLLECTION_BLOG}_${POST_STORY}`, name: 'The story of our pralines', group: 'Blog Posts', state: 'published' });
    expect(cmsId(`${COLLECTION_BLOG}_${POST_STORY}`)).toEqual({ collectionId: COLLECTION_BLOG, itemId: POST_STORY });
  });
});

describe('IDs and links', () => {
  it('accepts only Webflow IDs', () => {
    expect(validItemId('page', PAGE_ABOUT)).toBe(true);
    expect(validItemId('page', '../sites')).toBe(false);
    expect(validItemId('cms-item', `${COLLECTION_BLOG}_${POST_STORY}`)).toBe(true);
    expect(validItemId('cms-item', POST_STORY)).toBe(false);
  });

  it('links into the Designer', () => {
    expect(editorUrl('page', 'swiss-chocolate', PAGE_ABOUT)).toBe(`https://webflow.com/design/swiss-chocolate?pageId=${PAGE_ABOUT}`);
    expect(editorUrl('cms-item', 'swiss-chocolate', `${COLLECTION_BLOG}_${POST_STORY}`)).toBe(
      `https://webflow.com/design/swiss-chocolate?workflow=cms&collectionId=${COLLECTION_BLOG}&itemId=${POST_STORY}`,
    );
  });
});

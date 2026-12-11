/**
 * The stand-in Webflow site (fictitious): "Swiss Chocolate Co." in English with
 * German, French and Italian (Switzerland) as secondary locales, a few static
 * pages (text, rich text, a form, a component instance with overrides), two
 * components, and two CMS collections. Used by the tests, `npm run standin`,
 * the screenshots and the movies. Translations of these texts for the
 * Supertext stand-in are in samples.json.
 *
 * Webflow IDs are 24 hexadecimal characters; the ones here are made up.
 */

export const SITE_ID = '64f0c0ffee0000000000a001';
export const SECOND_SITE_ID = '64f0c0ffee0000000000a002';
export const SITE_NAME = 'Swiss Chocolate Co.';
export const SITE_SHORT_NAME = 'swiss-chocolate';

export const id = (prefix: string, n: number): string => prefix + n.toString(16).padStart(24 - prefix.length, '0');

export interface SeedLocale {
  id: string;
  cmsLocaleId: string;
  tag: string;
  displayName: string;
  enabled: boolean;
  subdirectory: string;
}

export const LOCALES: { primary: SeedLocale; secondary: SeedLocale[] } = {
  primary: { id: id('10c0', 1), cmsLocaleId: id('c10c', 1), tag: 'en', displayName: 'English', enabled: true, subdirectory: '' },
  secondary: [
    { id: id('10c0', 2), cmsLocaleId: id('c10c', 2), tag: 'de-CH', displayName: 'German (Switzerland)', enabled: true, subdirectory: 'de-ch' },
    { id: id('10c0', 3), cmsLocaleId: id('c10c', 3), tag: 'fr-CH', displayName: 'French (Switzerland)', enabled: true, subdirectory: 'fr-ch' },
    { id: id('10c0', 4), cmsLocaleId: id('c10c', 4), tag: 'it-CH', displayName: 'Italian (Switzerland)', enabled: false, subdirectory: 'it-ch' },
  ],
};

export const PAGE_HOME = id('ba9e', 1);
export const PAGE_ABOUT = id('ba9e', 2);
export const PAGE_CONTACT = id('ba9e', 3);
export const PAGE_TEMPLATE = id('ba9e', 4);
export const COMPONENT_FOOTER = id('c0de', 1);
export const COMPONENT_CTA = id('c0de', 2);
export const COMPONENT_LIBRARY = id('c0de', 3);
export const COLLECTION_BLOG = id('c011', 1);
export const COLLECTION_PRODUCTS = id('c011', 2);
export const POST_STORY = id('17e0', 1);
export const POST_ORIGINS = id('17e0', 2);
export const POST_TASTING = id('17e0', 3);
export const PRODUCT_DARK = id('17e0', 11);

/** App IDs of CMS items (`<collection ID>_<item ID>`). */
export const cms = (collectionId: string, itemId: string): string => `${collectionId}_${itemId}`;

type Node = Record<string, unknown> & { id: string; type: string };

export interface SeedPage {
  page: Record<string, unknown> & { id: string };
  nodes: Node[];
}

export interface SeedComponent {
  component: Record<string, unknown> & { id: string };
  nodes: Node[];
  properties: Record<string, unknown>[];
}

export interface SeedCollection {
  collection: Record<string, unknown> & { id: string; fields: Record<string, unknown>[] };
  items: (Record<string, unknown> & { id: string })[];
}

const node = (n: number) => `a245c12d-995b-55ee-5ec7-${String(n).padStart(12, '0')}`;

export function seed(): { pages: SeedPage[]; components: SeedComponent[]; collections: SeedCollection[] } {
  const updated = (day: number) => `2026-11-${String(day).padStart(2, '0')}T09:00:00.000Z`;
  const page = (pageId: string, title: string, slug: string, day: number, extra: Record<string, unknown> = {}) => ({
    id: pageId,
    siteId: SITE_ID,
    title,
    slug,
    parentId: null,
    collectionId: null,
    createdOn: updated(1),
    lastUpdated: updated(day),
    archived: false,
    draft: false,
    canBranch: true,
    isBranch: false,
    localeId: LOCALES.primary.id,
    publishedPath: `/${slug}`,
    ...extra,
  });
  return {
    pages: [
      {
        page: page(PAGE_ABOUT, 'About us', 'about-us', 20, {
          seo: { title: 'About Swiss Chocolate Co.', description: 'Family-run chocolate makers in Bern since 1932.' },
          openGraph: { title: 'About Swiss Chocolate Co.', titleCopied: true, description: 'Family-run chocolate makers in Bern since 1932.', descriptionCopied: true },
        }),
        nodes: [
          { id: node(1), type: 'text', text: { html: '<h1>Our story</h1>', text: 'Our story' }, attributes: {} },
          {
            id: node(2),
            type: 'text',
            text: {
              html: '<p>We make <strong>bean-to-bar</strong> chocolate in our workshop in Bern. <a href="https://example.com/visit" data-w-id="b31070f2-1">Visit us</a> on Saturdays.</p>',
              text: 'We make bean-to-bar chocolate in our workshop in Bern. Visit us on Saturdays.',
            },
            attributes: {},
          },
          { id: node(3), type: 'image', image: { alt: 'Our workshop in Bern', assetId: id('a55e', 1) }, attributes: {} },
          { id: node(4), type: 'text', text: { html: '<span data-w-id="b31070f2-2">1932</span>', text: '1932' }, attributes: {} },
          {
            id: node(5),
            type: 'component-instance',
            componentId: COMPONENT_CTA,
            propertyOverrides: [
              { propertyId: id('9909', 1), type: 'Plain Text', label: 'Heading', text: { html: null, text: 'Made in Bern since 1932' } },
              { propertyId: id('9909', 2), type: 'Rich Text', label: 'Body', text: { html: '<div><p>Taste our <em>dark chocolate</em> today.</p></div>', text: null } },
            ],
          },
        ],
      },
      {
        page: page(PAGE_HOME, 'Home', '', 22, {
          seo: { title: 'Swiss Chocolate Co.', description: 'Handmade chocolate from Bern.' },
          openGraph: { title: 'Fresh from our workshop', titleCopied: false, description: 'Handmade chocolate from Bern.', descriptionCopied: true },
          publishedPath: '/',
        }),
        nodes: [
          { id: node(11), type: 'text', text: { html: '<h1>Handmade chocolate from Bern</h1>', text: 'Handmade chocolate from Bern' }, attributes: {} },
          { id: node(12), type: 'text', text: { html: '<div><h3>New this winter</h3><p>Our hazelnut pralines are back.</p></div>', text: 'New this winter Our hazelnut pralines are back.' }, attributes: {} },
          { id: node(13), type: 'search-button', value: 'Search', attributes: {} },
        ],
      },
      {
        page: page(PAGE_CONTACT, 'Contact', 'contact', 18, {
          seo: { title: 'Contact us', description: 'Write to us or visit the workshop.' },
          openGraph: { title: 'Contact us', titleCopied: true, description: 'Write to us or visit the workshop.', descriptionCopied: true },
        }),
        nodes: [
          { id: node(21), type: 'text', text: { html: '<h2>Write to us</h2>', text: 'Write to us' }, attributes: {} },
          { id: node(22), type: 'text-input', placeholder: 'Your email address', attributes: {} },
          {
            id: node(23),
            type: 'select',
            choices: [
              { value: 'order', text: 'An order' },
              { value: 'visit', text: 'A visit' },
            ],
            attributes: {},
          },
          { id: node(24), type: 'submit-button', value: 'Send', waitingText: 'Please wait…', attributes: {} },
        ],
      },
      // A CMS template page: no static text (Webflow returns none); not listed.
      { page: page(PAGE_TEMPLATE, 'Blog Posts Template', 'detail_blog-post', 10, { collectionId: COLLECTION_BLOG }), nodes: [] },
    ],
    components: [
      {
        component: { id: COMPONENT_FOOTER, name: 'Footer', group: 'Layout', description: 'Site footer', readonly: false },
        nodes: [
          { id: node(31), type: 'text', text: { html: '<p>Swiss Chocolate Co., Marktgasse 12, 3011 Bern</p>', text: 'Swiss Chocolate Co., Marktgasse 12, 3011 Bern' }, attributes: {} },
          { id: node(32), type: 'text', text: { html: '<a href="/contact" data-w-id="b31070f2-3">Contact us</a>', text: 'Contact us' }, attributes: {} },
        ],
        properties: [],
      },
      {
        component: { id: COMPONENT_CTA, name: 'CTA banner', group: 'Marketing', description: '', readonly: false },
        nodes: [{ id: node(41), type: 'text', text: { html: '<div>Order now</div>', text: 'Order now' }, attributes: {} }],
        properties: [
          { propertyId: id('9909', 1), type: 'Plain Text', label: 'Heading', text: { html: null, text: 'Fresh from our workshop' } },
          { propertyId: id('9909', 2), type: 'Rich Text', label: 'Body', text: { html: '<div><p>Free delivery in Switzerland.</p></div>', text: null } },
          { propertyId: id('9909', 3), type: 'Alt Text', label: 'Image alt', text: { html: null, text: 'A bar of dark chocolate' } },
        ],
      },
      // From a workspace library: read-only, not listed.
      { component: { id: COMPONENT_LIBRARY, name: 'Shared logo', group: 'Library', readonly: true }, nodes: [], properties: [] },
    ],
    collections: [
      {
        collection: {
          id: COLLECTION_BLOG,
          displayName: 'Blog Posts',
          singularName: 'Blog Post',
          slug: 'blog-posts',
          fields: [
            { id: id('f1e1', 1), slug: 'name', displayName: 'Name', type: 'PlainText', isRequired: true, isEditable: true },
            { id: id('f1e1', 2), slug: 'slug', displayName: 'Slug', type: 'PlainText', isRequired: true, isEditable: true },
            { id: id('f1e1', 3), slug: 'post-body', displayName: 'Post body', type: 'RichText', isRequired: false, isEditable: true },
            { id: id('f1e1', 4), slug: 'post-summary', displayName: 'Post summary', type: 'PlainText', isRequired: false, isEditable: true },
            { id: id('f1e1', 5), slug: 'main-image', displayName: 'Main image', type: 'Image', isRequired: false, isEditable: true },
            { id: id('f1e1', 6), slug: 'featured', displayName: 'Featured', type: 'Switch', isRequired: false, isEditable: true },
            { id: id('f1e1', 7), slug: 'category', displayName: 'Category', type: 'Option', isRequired: false, isEditable: true },
          ],
        },
        items: [
          {
            id: POST_STORY,
            cmsLocaleId: LOCALES.primary.cmsLocaleId,
            lastPublished: updated(15),
            lastUpdated: updated(21),
            createdOn: updated(2),
            isArchived: false,
            isDraft: false,
            fieldData: {
              name: 'The story of our pralines',
              slug: 'the-story-of-our-pralines',
              'post-body':
                '<h2>Since 1932</h2><p>Every praline is filled by hand. <a href="/contact">Ask us</a> about workshops.</p><figure class="w-richtext-figure-type-image"><div><img src="https://cdn.example/praline.jpg" alt="Pralines on a tray"></div><figcaption>Fresh pralines</figcaption></figure><div class="w-embed"><script>track()</script></div>',
              'post-summary': 'How our pralines are made.',
              'main-image': { fileId: id('f11e', 1), url: 'https://cdn.example/praline.jpg', alt: 'Pralines' },
              featured: true,
              category: 'a1b2c3',
            },
          },
          {
            id: POST_ORIGINS,
            cmsLocaleId: LOCALES.primary.cmsLocaleId,
            lastPublished: null,
            lastUpdated: updated(19),
            createdOn: updated(3),
            isArchived: false,
            isDraft: true,
            fieldData: {
              name: 'Where our cocoa comes from',
              slug: 'where-our-cocoa-comes-from',
              'post-body': '<p>We buy cocoa directly from farmers in <strong>Ecuador</strong>.</p>',
              'post-summary': 'Fair cocoa, from the farm to Bern.',
            },
          },
          {
            id: POST_TASTING,
            cmsLocaleId: LOCALES.primary.cmsLocaleId,
            lastPublished: updated(12),
            lastUpdated: updated(12),
            createdOn: updated(4),
            isArchived: false,
            isDraft: false,
            fieldData: {
              name: 'Tasting evening in December',
              slug: 'tasting-evening-in-december',
              'post-body': '<p>Join us for a tasting of five dark chocolates.</p>',
              'post-summary': 'Five dark chocolates, one evening.',
            },
          },
        ],
      },
      {
        collection: {
          id: COLLECTION_PRODUCTS,
          displayName: 'Products',
          singularName: 'Product',
          slug: 'products',
          fields: [
            { id: id('f1e1', 11), slug: 'name', displayName: 'Name', type: 'PlainText', isRequired: true, isEditable: true },
            { id: id('f1e1', 12), slug: 'slug', displayName: 'Slug', type: 'PlainText', isRequired: true, isEditable: true },
            { id: id('f1e1', 13), slug: 'description', displayName: 'Description', type: 'RichText', isRequired: false, isEditable: true },
            { id: id('f1e1', 14), slug: 'price', displayName: 'Price', type: 'Number', isRequired: false, isEditable: true },
          ],
        },
        items: [
          {
            id: PRODUCT_DARK,
            cmsLocaleId: LOCALES.primary.cmsLocaleId,
            lastPublished: updated(10),
            lastUpdated: updated(10),
            createdOn: updated(5),
            isArchived: false,
            isDraft: false,
            fieldData: { name: 'Dark chocolate 72%', slug: 'dark-chocolate-72', description: '<p>Intense and fruity, with cocoa from Ecuador.</p>', price: 6.5 },
          },
        ],
      },
    ],
  };
}

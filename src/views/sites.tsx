import { Layout, type PageContext } from './layout.js';

/** The sites one Webflow authorization covers: pick the one to translate. */
export function SitesPage(props: { ctx: PageContext; current: string; sites: { id: string; name: string }[] }) {
  const { ctx } = props;
  const { t } = ctx;
  const heading = t.t('site.heading');
  return (
    <Layout ctx={ctx} title={heading}>
      <h1>{heading}</h1>
      <p class="intro">{t.t('site.intro')}</p>
      <section class="card">
        <ul class="sites">
          {props.sites.map((site) => (
            <li>
              <a href={`/sites/${encodeURIComponent(site.id)}`} class={site.id === props.current ? 'active' : ''}>
                {site.name}
              </a>
            </li>
          ))}
        </ul>
      </section>
    </Layout>
  );
}

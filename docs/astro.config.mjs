import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';
import starlightLlmsTxt from 'starlight-llms-txt';

const site = process.env.DOCS_SITE || 'https://acta.kurvball.ca';
const base = (process.env.DOCS_BASE || '').replace(/\/+$/, '');

const llmsTxt = starlightLlmsTxt({
  description:
    "Acta is the record of an agent's run: one JSON format for what an agent did, and the code that reads it from Claude Code, the Agent SDK and the Messages API, folds it, compares it and scrubs it. It runs nothing itself.",
  details:
    'A record is `{ version: 1, source, title?, events }`; `replay` folds it into the run model, and `canonical` gives the form two runs of the same work share. Readers come from `@kurvball/acta/claude-code`, `@kurvball/acta/agent-sdk`, `@kurvball/acta/messages`, `@kurvball/acta/otel`, `@kurvball/acta/snapshots` and `@kurvball/acta/markdown`. Every reader scrubs by default.',
  customSets: [
    { label: 'Start', paths: ['index', 'get-started'], description: 'what Acta is and how to install it' },
    {
      label: 'Learn',
      paths: ['concepts/**'],
      description: 'the record, what scrubbing removes, and how two runs compare',
    },
    { label: 'Do', paths: ['guides/**'], description: 'guides for one task each' },
    {
      label: 'Look up',
      paths: ['reference/**', 'upgrade/**', 'changelog'],
      description:
        'the CLI, the JSON contract, the library API, the canonical algorithm, the OpenTelemetry mapping, versions and the changelog',
    },
  ],
  exclude: ['404'],
});

export default defineConfig({
  site,
  ...(base && { base }),
  integrations: [
    starlight({
      title: 'Acta',
      description: "The record of an agent's run: one JSON format for what an agent did.",
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/kurvball/acta' }],
      editLink: { baseUrl: 'https://github.com/kurvball/acta/edit/main/docs/' },
      components: { SiteTitle: './src/components/SiteTitle.astro' },
      lastUpdated: false,
      favicon: '/favicon.svg',
      disable404Route: true,
      plugins: [
        llmsTxt,
        ...(base
          ? []
          : [
              starlightLinksValidator({ errorOnRelativeLinks: false, exclude: ['/llms*.txt', '/schema/**'] }),
            ]),
      ],
      sidebar: [
        {
          label: 'Start',
          items: [
            { label: 'Overview', link: '/' },
            { label: 'Get started', link: '/get-started/' },
          ],
        },
        {
          label: 'Learn',
          items: [
            {
              label: 'Concepts',
              items: [
                { label: 'The record', link: '/concepts/record/' },
                { label: 'Scrubbing', link: '/concepts/scrubbing/' },
                { label: 'Comparing runs', link: '/concepts/comparing/' },
              ],
            },
          ],
        },
        { label: 'Do', items: [{ label: 'Guides', items: [{ autogenerate: { directory: 'guides' } }] }] },
        {
          label: 'Look up',
          items: [
            {
              label: 'Reference',
              items: [
                { label: 'CLI', link: '/reference/cli/' },
                { label: 'JSON contract', link: '/reference/json/' },
                { label: 'Library API', link: '/reference/library/' },
                { label: 'The canonical algorithm', link: '/reference/canonical/' },
                { label: 'OpenTelemetry mapping', link: '/reference/opentelemetry/' },
                { label: 'MCP and the skill', link: '/reference/mcp/' },
                { label: 'Versions and releases', link: '/reference/versioning/' },
              ],
            },
            { label: 'Upgrade guides', items: [{ label: 'Upgrade to 1.0', link: '/upgrade/v1/' }] },
            { label: 'Changelog', link: '/changelog/' },
          ],
        },
      ],
    }),
  ],
});

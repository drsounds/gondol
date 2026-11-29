# hm:// protocol docs

The Docusaurus site for gondol's Hermes (hm:// URIs, `src/hermes/`). Published by
`.github/workflows/docs.yml` with the VitePress docs, at https://drsounds.github.io/gondol/hermes/.

```bash
npm install
npm start        # http://localhost:3000/gondol/hermes/
npm run build    # into build/
```

`HERMES_DOCS_BASE_URL` overrides the base path (default `/gondol/hermes/`). It isn't part of the
framework's install: it has its own package.json.

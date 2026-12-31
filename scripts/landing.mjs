import { readdirSync, writeFileSync } from 'node:fs';

const dir = new URL('../components/landing-variants/', import.meta.url);
const names = readdirSync(dir).filter((f) => f.endsWith('.tsx')).map((f) => f.slice(0, -4));
const name = process.argv[2];
if (!names.includes(name)) {
  console.log(`Usage: npm run landing <name>\nAvailable: ${names.join(', ')}`);
  process.exit(name ? 1 : 0);
}
writeFileSync(new URL('active.ts', dir), `// Live landing page. Switch with: npm run landing <name>\nexport { default } from './${name}';\n`);
console.log(`Landing is now "${name}". Commit and push to deploy.`);

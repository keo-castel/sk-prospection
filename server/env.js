// Lecture des variables d'environnement : une valeur laissée à « … » (modèle du README) compte comme vide.
const PLACEHOLDER = /^(…|\.\.\.|xxx+|changeme|your[-_].*|.*YOUR-PROJECT.*)$/i;
export function env(name) {
  const v = (process.env[name] || '').trim();
  return v && !PLACEHOLDER.test(v) ? v : '';
}

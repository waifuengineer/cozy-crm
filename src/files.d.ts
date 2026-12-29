declare module "*.html" {
  const text: string;
  export default text;
}
declare module "*.md" {
  const text: string;
  export default text;
}
declare module "*/app-with-deps.js" {
  const file: ArrayBuffer;
  export default file;
}

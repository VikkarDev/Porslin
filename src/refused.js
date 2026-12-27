// `code` is a key under "errors" in the language files
export class Refused extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

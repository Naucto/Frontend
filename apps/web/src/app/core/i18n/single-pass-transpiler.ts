import { Injectable } from '@angular/core';
import { DefaultTranspiler, getValue, type TranspileParams } from '@jsverse/transloco';

/**
 * Transloco's own transpiler scans the string again after each substitution, so a parameter whose
 * value holds a placeholder is substituted in turn: a game named `{{name}}` never stops being
 * replaced and freezes the tab of everyone shown it. This one replaces every placeholder of the
 * translation in one pass and never reads what it inserted. A placeholder resolves as before: the
 * parameter at its path, else the translation of that key, else nothing.
 */
@Injectable()
export class SinglePassTranspiler extends DefaultTranspiler {
  override transpile(request: TranspileParams): unknown {
    const { value, params = {}, translation, key } = request;
    if (typeof value !== 'string') {
      return super.transpile(request);
    }
    return value.replace(this.interpolationMatcher, (_placeholder, path: string) => {
      const name = path.trim();
      // What the app passes is a string or a number, which the replacement turns into text as
      // Transloco's own does.
      const param = getValue(params, name) as string | number | null | undefined;
      if (param !== undefined && param !== null) {
        return String(param);
      }
      const referenced: unknown = translation[name];
      return referenced !== undefined && referenced !== null
        ? String(this.transpile({ value: referenced, params, translation, key }))
        : '';
    });
  }
}

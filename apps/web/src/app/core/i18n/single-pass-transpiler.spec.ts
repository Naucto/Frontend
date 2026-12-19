import { TestBed } from '@angular/core/testing';
import { DefaultTranspiler, type Translation } from '@jsverse/transloco';
import { describe, expect, it } from 'vitest';

import { SinglePassTranspiler } from './single-pass-transpiler';

const translation: Translation = { greeting: 'Hello {{ name }}', count: '{{n}} of {{max}}' };

function transpile(value: unknown, params?: Record<string, unknown>): unknown {
  const transpiler = TestBed.runInInjectionContext(() => new SinglePassTranspiler());
  return transpiler.transpile({ value, params, translation, key: 'any' });
}

function transpileAsTransloco(value: unknown, params?: Record<string, unknown>): unknown {
  const transpiler = TestBed.runInInjectionContext(() => new DefaultTranspiler());
  return transpiler.transpile({ value, params, translation, key: 'any' });
}

describe('SinglePassTranspiler', () => {
  it.each(['{{name}}', 'x{{name}}', '{{ name }}{{name}}', '{{other}}', 'x{{y}}', '{{greeting}}'])(
    'inserts a value holding a placeholder (%s) as it is',
    (name) => {
      expect(transpile('By {{name}}, {{other}}', { name, other: 'z' })).toBe(`By ${name}, z`);
    },
  );

  it('inserts a value holding a placeholder as it is through a referenced translation', () => {
    // A placeholder naming another key is filled with the same params: the value it inserts is not
    // read again either.
    expect(transpile('Says {{greeting}}', { name: '{{name}}' })).toBe('Says Hello {{name}}');
  });

  it.each<[string, Record<string, unknown> | undefined]>([
    ['No placeholder', { name: 'Ada' }],
    ['By {{name}}', { name: 'Ada' }],
    ['By {{ name }}', { name: 'Ada' }],
    ['{{n}} of {{max}}', { n: 3, max: 10 }],
    ['{{name}} and {{name}} again', { name: 'Ada' }],
    ['Made by {{ maker.name }}', { maker: { name: 'Ada' } }],
    ['Made by {{maker.name}}', { 'maker.name': 'Ada' }],
    ['Zero is {{n}}, nothing is {{none}}', { n: 0, none: null }],
    ['Missing {{name}} here', {}],
    ['Missing {{name}} here', undefined],
    ['Says {{greeting}}', { name: 'Ada' }],
    ['Counts {{count}}', { n: 1, max: 2 }],
    ['An {{ }} empty placeholder', {}],
  ])('substitutes %s as Transloco does', (value, params) => {
    expect(transpile(value, params)).toBe(transpileAsTransloco(value, params));
  });

  it('substitutes the strings of an object and an array as Transloco does', () => {
    const object = { a: { b: 'Hi {{ name }}' }, c: 'kept {{name}}' };
    const objectParams = { 'a.b': { name: '{{name}}' } };
    expect(transpile(object, objectParams)).toEqual({
      a: { b: 'Hi {{name}}' },
      c: 'kept {{name}}',
    });

    const array = ['A {{name}}', 'B {{name}}'];
    expect(transpile(array, { name: 'Ada' })).toEqual(transpileAsTransloco(array, { name: 'Ada' }));
    expect(transpile(array, { name: '{{name}}' })).toEqual(['A {{name}}', 'B {{name}}']);
  });
});

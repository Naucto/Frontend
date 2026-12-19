import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { describe, expect, it } from 'vitest';

import { signedOutMatch } from './auth.guard';
import { AuthStore } from './auth.store';

@Component({ template: '' })
class Page {}

/** Where the site's address leads, under the same pair of routes the app declares there. */
const landing = async (authenticated: boolean): Promise<string> => {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthStore, useValue: { isAuthenticated: () => authenticated } },
      provideRouter([
        { path: '', pathMatch: 'full', canMatch: [signedOutMatch], component: Page },
        { path: '', redirectTo: 'hub', pathMatch: 'full' },
        { path: 'hub', component: Page },
      ]),
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/');
  return TestBed.inject(Router).url;
};

describe('signedOutMatch', () => {
  it('keeps a visitor who is not signed in on the address', async () => {
    expect(await landing(false)).toBe('/');
  });

  it('lets a signed-in reader go on to the next route', async () => {
    expect(await landing(true)).toBe('/hub');
  });
});

import { describe, expect, it } from 'vitest';
import {
  STANDARDS,
  STANDARD_COVERAGE,
  STANDARD_KEYS,
  StandardsQuerySchema,
  categoriesForCwe,
  mergeStandardsViews,
  standardsView,
} from './standards-views.js';

const byId = (v: ReturnType<typeof standardsView>) => Object.fromEntries(v.categories.map((c) => [c.id, c]));

describe('catalogue', () => {
  it('has the ten categories of each standard with unique ids', () => {
    for (const key of STANDARD_KEYS) {
      const ids = STANDARDS[key].categories.map((c) => c.id);
      expect(ids).toHaveLength(10);
      expect(new Set(ids).size).toBe(10);
    }
    expect(STANDARDS.owasp_top10_2021.categories[0]).toEqual({ id: 'A01', name: 'Broken Access Control' });
    expect(STANDARDS.owasp_api_top10_2023.categories[8]).toEqual({ id: 'API9', name: 'Improper Inventory Management' });
  });
});

describe('categoriesForCwe', () => {
  it('maps OWASP 2021 through the shared CWE table', () => {
    expect(categoriesForCwe('owasp_top10_2021', ['CWE-79', 'CWE-89', 'CWE-918'])).toEqual(expect.arrayContaining(['A03', 'A10']));
  });
  it('maps the small API table, ignoring unknown and malformed CWEs', () => {
    expect(categoriesForCwe('owasp_api_top10_2023', ['CWE-918', 'cwe-639', 'junk', 'CWE-1'])).toEqual(['API7', 'API1']);
  });
  it('an unmapped CWE yields nothing (no guessed category)', () => {
    expect(categoriesForCwe('owasp_top10_2021', ['CWE-99999'])).toEqual([]);
  });
});

describe('standardsView (OWASP Top 10 2021)', () => {
  it('with no module assessed, every category is not_assessed', () => {
    const v = standardsView('owasp_top10_2021', [], []);
    expect(v.categories.every((c) => c.assessment === 'not_assessed')).toBe(true);
  });
  it('a category is assessed only when a covering module is in the assessed list', () => {
    const v = byId(standardsView('owasp_top10_2021', ['05'], []));
    expect(v.A06!.assessment).toBe('assessed');
    expect(v.A03!.assessment).toBe('not_assessed'); // needs module 01, which did not complete
    expect(v.A06!.reason).toContain('module 05');
  });
  it('categories no implemented check covers stay not_assessed even when every module ran', () => {
    const v = byId(standardsView('owasp_top10_2021', ['01', '05', '06', '13'], []));
    expect(v.A04!.assessment).toBe('not_assessed');
    expect(v.A09!.assessment).toBe('not_assessed');
    expect(v.A04!.reason).toMatch(/none of our checks/i);
  });
  it('an assessed category with zero findings is assessed with count 0, never "passed" wording', () => {
    const v = standardsView('owasp_top10_2021', ['01'], []);
    const a03 = byId(v).A03!;
    expect(a03.assessment).toBe('assessed');
    expect(a03.findingCount).toBe(0);
    // Category texts only: the disclaimer itself says "not that the category is secure".
    expect(JSON.stringify(v.categories).toLowerCase()).not.toMatch(/compliant|\bpassed\b|\bsecure\b/);
  });
  it('counts findings by CWE and notes findings that sit in a not-assessed category', () => {
    const v = byId(
      standardsView('owasp_top10_2021', ['01'], [
        { cwe: ['CWE-89'], severity: 'high' },
        { cwe: ['CWE-79', 'CWE-89'], severity: 'medium' },
        { cwe: ['CWE-1104'], severity: 'low' }, // A06, module 05 not assessed
      ]),
    );
    expect(v.A03!.findingCount).toBe(2); // one finding with two CWEs of the same category counts once
    expect(v.A06!.assessment).toBe('not_assessed');
    expect(v.A06!.findingCount).toBe(1);
    expect(v.A06!.reason).toMatch(/1 finding from other checks/);
  });
  it('always carries the not-a-compliance-report disclaimer', () => {
    expect(standardsView('owasp_top10_2021', [], []).disclaimer).toMatch(/not a compliance report/i);
  });
});

describe('standardsView (OWASP API Top 10 2023)', () => {
  it('only API7, API8 and API9 can be assessed today, and API9 needs module 03', () => {
    const none = byId(standardsView('owasp_api_top10_2023', ['01', '05', '06', '13'], []));
    expect(none.API7!.assessment).toBe('assessed');
    expect(none.API8!.assessment).toBe('assessed');
    expect(none.API9!.assessment).toBe('not_assessed');
    const withInventory = byId(standardsView('owasp_api_top10_2023', ['03'], []));
    expect(withInventory.API9!.assessment).toBe('assessed');
    expect(withInventory.API1!.assessment).toBe('not_assessed');
  });
});

describe('STANDARD_COVERAGE (module view of the coverage table)', () => {
  it('lists exactly what the implemented modules can assess', () => {
    expect(STANDARD_COVERAGE['01']).toEqual(['A01', 'A02', 'A03', 'A07', 'A08', 'A10', 'API7']);
    expect(STANDARD_COVERAGE['05']).toEqual(['A06']);
    expect(STANDARD_COVERAGE['06']).toEqual(['A07']);
    expect(STANDARD_COVERAGE['13']).toEqual(['A05', 'API8']);
    expect(STANDARD_COVERAGE['03']).toEqual(['API9']);
  });
  it('modules 09, 10 and 04 cover no category', () => {
    for (const m of ['09', '10', '04']) expect(STANDARD_COVERAGE[m]).toBeUndefined();
  });
});

describe('mergeStandardsViews', () => {
  const v = (mods: string[], cwe: string[][] = []) =>
    standardsView('owasp_top10_2021', mods, cwe.map((c) => ({ cwe: c, severity: 'high' })));
  it('assessed only when assessed in every project; findings are summed', () => {
    const m = byId(mergeStandardsViews([v(['01', '05'], [['CWE-89']]), v(['01'], [['CWE-89']])]));
    expect(m.A03!.assessment).toBe('assessed');
    expect(m.A03!.findingCount).toBe(2);
    expect(m.A06!.assessment).toBe('not_assessed');
    expect(m.A06!.reason).toMatch(/only 1 of 2 projects/);
  });
  it('a single view is returned unchanged; no views gives no categories', () => {
    const one = v(['01']);
    expect(mergeStandardsViews([one])).toBe(one);
    expect(mergeStandardsViews([]).categories).toEqual([]);
  });
});

describe('StandardsQuerySchema', () => {
  it('requires a known standard, optional UUID project', () => {
    expect(StandardsQuerySchema.safeParse({ standard: 'owasp_top10_2021' }).success).toBe(true);
    expect(StandardsQuerySchema.safeParse({ standard: 'pci' }).success).toBe(false);
    expect(StandardsQuerySchema.safeParse({ standard: 'owasp_top10_2021', projectId: 'x' }).success).toBe(false);
  });
});

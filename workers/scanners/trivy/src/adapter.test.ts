import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ecosystemsFromResults, parseInventory, parseLicenses, trivyAdapter } from './adapter.js';

const samplePath = fileURLToPath(new URL('../samples/raw-output.json', import.meta.url));
const rawText = readFileSync(samplePath, 'utf8');
const ctx = { targetRoot: '/scan' };

describe('trivyAdapter', () => {
  const out = trivyAdapter.parse(rawText, ctx);

  it('emits one finding per vulnerability and skips results without any', () => {
    expect(out).toHaveLength(4);
  });

  it('maps core fields for module 05 with confirmed confidence and no raw/evidence', () => {
    const lodash = out.find((f) => f.ruleId === 'CVE-2021-23337')!;
    expect(lodash).toMatchObject({
      scanner: 'trivy',
      moduleId: '05',
      severity: 'high',
      confidence: 'confirmed',
      file: 'package-lock.json',
      cwe: ['CWE-77', 'CWE-94'],
    });
    expect(lodash.title.startsWith('lodash 4.17.20: ')).toBe(true);
    expect(lodash.line).toBeUndefined();
    expect(lodash.raw).toBeUndefined();
  });

  it('fills the package field', () => {
    const lodash = out.find((f) => f.ruleId === 'CVE-2021-23337')!;
    expect(lodash.package).toEqual({
      ecosystem: 'npm',
      name: 'lodash',
      installedVersion: '4.17.20',
      fixedVersion: '4.17.21',
      advisoryIds: ['CVE-2021-23337'],
      cvssScore: 7.2,
    });
    const flask = out.find((f) => f.ruleId === 'CVE-2023-30861')!;
    expect(flask.package?.ecosystem).toBe('pypi');
    expect(flask.package?.fixedVersion).toBe('2.2.5');
  });

  it('prefers the fixed version on the installed major line and the best CVSS score', () => {
    const qs = out.find((f) => f.ruleId === 'CVE-2022-24999')!;
    expect(qs.package?.fixedVersion).toBe('6.5.3');
    expect(qs.package?.cvssScore).toBe(7.5);
  });

  it('maps severities including UNKNOWN to info', () => {
    expect(out.find((f) => f.ruleId === 'GHSA-0000-fake-0001')?.severity).toBe('info');
    expect(out.find((f) => f.ruleId === 'CVE-2023-30861')?.severity).toBe('medium');
  });

  it('handles a missing fix, missing CWE and missing CVSS', () => {
    const f = out.find((x) => x.ruleId === 'GHSA-0000-fake-0001')!;
    expect(f.package?.fixedVersion).toBeNull();
    expect(f.package?.cvssScore).toBeNull();
    expect(f.cwe).toBeUndefined();
  });

  it('returns a deterministic order: severity, file, package, version, id', () => {
    expect(out.map((f) => f.ruleId)).toEqual([
      'CVE-2021-23337',
      'CVE-2022-24999',
      'CVE-2023-30861',
      'GHSA-0000-fake-0001',
    ]);
    const reversed = JSON.parse(rawText);
    reversed.Results.reverse();
    expect(trivyAdapter.parse(reversed, ctx).map((f) => f.ruleId)).toEqual(out.map((f) => f.ruleId));
  });

  it('truncates long titles and descriptions', () => {
    const big = {
      Results: [
        {
          Target: 'package-lock.json',
          Type: 'npm',
          Vulnerabilities: [
            {
              VulnerabilityID: 'CVE-0000-0001',
              PkgName: 'p',
              InstalledVersion: '1.0.0',
              Severity: 'LOW',
              Title: 'x'.repeat(500),
              Description: 'y'.repeat(5000),
            },
          ],
        },
      ],
    };
    const [f] = trivyAdapter.parse(big, ctx);
    expect(f!.title.length).toBeLessThanOrEqual(200);
    expect(f!.description!.length).toBeLessThanOrEqual(1000);
  });

  it('accepts parsed objects, empty results and rejects bad input without echoing it', () => {
    expect(trivyAdapter.parse(JSON.parse(rawText), ctx)).toHaveLength(4);
    expect(trivyAdapter.parse('', ctx)).toEqual([]);
    expect(trivyAdapter.parse('{"Results":null}', ctx)).toEqual([]);
    expect(() => trivyAdapter.parse('nope', ctx)).toThrow(/trivy/);
    expect(() => trivyAdapter.parse('[]', ctx)).toThrow(/Results/);
  });
});

describe('parseInventory / parseLicenses', () => {
  it('lists packages with ecosystem, relationship and file', () => {
    const inv = parseInventory(rawText);
    expect(inv).toHaveLength(6);
    expect(inv.find((p) => p.name === 'express')).toEqual({
      ecosystem: 'npm',
      name: 'express',
      version: '4.17.1',
      relationship: 'direct',
      licenses: ['MIT'],
      file: 'package-lock.json',
    });
    expect(inv.find((p) => p.name === 'qs')?.relationship).toBe('indirect');
    // Relationship missing in the report -> unknown; pip maps to pypi.
    expect(inv.find((p) => p.name === 'Jinja2')).toMatchObject({
      ecosystem: 'pypi',
      relationship: 'unknown',
      file: 'requirements.txt',
    });
  });

  it('merges licence results into the inventory by package name', () => {
    const inv = parseLicenses(rawText);
    expect(inv.find((p) => p.name === 'lodash')?.licenses).toEqual(['MIT']);
    expect(inv.find((p) => p.name === 'left-padish')?.licenses).toEqual(['GPL-3.0-only']);
    // A package that already had a licence keeps it and gains no duplicates.
    expect(inv.find((p) => p.name === 'express')?.licenses).toEqual(['MIT']);
    expect(inv.find((p) => p.name === 'Flask')?.licenses).toEqual([]);
  });

  it('never throws on malformed input', () => {
    for (const bad of ['', 'nope', '[]', 'null', '{"Results":"x"}', '{"Results":[null,1,{"Packages":[null,{}]}]}']) {
      expect(parseInventory(bad)).toEqual([]);
      expect(parseLicenses(bad)).toEqual([]);
      expect(ecosystemsFromResults(bad)).toEqual([]);
    }
    expect(parseInventory(42 as unknown as object)).toEqual([]);
  });

  it('dedupes identical package entries', () => {
    const dup = {
      Results: [
        {
          Target: 'package-lock.json',
          Type: 'npm',
          Packages: [
            { Name: 'a', Version: '1.0.0' },
            { Name: 'a', Version: '1.0.0' },
          ],
        },
      ],
    };
    expect(parseInventory(dup)).toHaveLength(1);
  });
});

describe('ecosystemsFromResults', () => {
  it('returns reported ecosystems with their files, merging pnpm/npm and excluding licence results', () => {
    expect(ecosystemsFromResults(rawText)).toEqual([
      { name: 'npm', files: ['package-lock.json', 'pnpm-lock.yaml'] },
      { name: 'pypi', files: ['requirements.txt'] },
    ]);
  });
});

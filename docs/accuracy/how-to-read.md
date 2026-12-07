# How to read these numbers

- Precision: of the findings the scanner reported, how many were real. 0.72 means about 72 in 100 reported items were real and 28 were false alarms (module 01 on the combined corpus, `phase1-baseline-summary.md`).
- Recall: of the real problems in our test set, how many the scanner reported. 0.43 means it found about 43 in 100 and missed the rest. A missed problem produces no output, so recall is the number that tells you how much the scanner does not show.
- N: how many cases sit behind a figure. Precision N is true plus false positives, recall N is true positives plus misses. Always read it with the figure.
- 95% confidence interval (Wilson): the range the true rate probably lies in, given only N cases. "1.00 [0.70, 1.00] N=9" means 9 of 9, and the data cannot rule out a true rate as low as 0.70. Small N gives wide ranges. Do not compare two figures whose ranges overlap and call one better.
- Dev and holdout: dev cases may have been used to tune rules, so dev numbers are optimistic. Holdout cases were never used to tune; they are the fairer number, but only as fair as the process that kept them apart.
- Test sets are written by us. Our own fixtures are easier than other people's code. Treat every figure as an upper-ish estimate for real projects, not a promise.

## Why 100% is impossible

Some questions cannot be decided from code alone (for example whether a route should require a login). Scanners only look for patterns they were given, so types of problems nobody wrote a rule for are never reported. Every rule set also raises false alarms. Lowering false alarms lowers recall, and the reverse. So we publish measured rates with intervals, and "not measured" where we have no test set.

## Why "no issues found in assessed scope" is not "secure"

- It only covers what was scanned: the languages, file types and modules that ran. Module 13 reports Docker Compose and GitHub Actions files as scanned but found nothing on any Compose or Actions test case (0 of 14 planted issues), so "nothing found" there means "the engine cannot see these", not "these are safe".
- It only covers classes with rules. In module 01, 9 of 17 tested classes have zero recall today (`phase1-baseline-summary.md`).
- It does not cover git history, live behaviour, business logic, or anything marked "not assessed".
- A tool that is wrong 57 times in 100 on module 01 recall still prints "no findings" on most of the cases it misses.

Read "no issues found" as "nothing seen by the checks that ran, within the stated recall", and check the not-assessed list in the report.

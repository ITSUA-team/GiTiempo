# Design

## Context

The admin-pages spec already requires aggregate filters and matching exports. The saved-reports spec requires strict writes. The Reports section of docs/ui/pages-admin.md still lists Tracked and describes both an all-loaded footer and a filtered footer. Clarify the distinction between loaded summary cards and filtered totals. The same section has stale Billable hours labels and admin-pages mentions a backend CSV request alongside browser serialization. Keep those separate from #472.

## Goals / Non-Goals

Simplify Reports Hours, keep old presets usable and make percentages readable and verifiable. Leave Projects, Billable hours, global styles, PrimeVue defaults, database contents, grouping and aggregation APIs alone.

## Decisions

### Shared and API

Follow root and apps/api/AGENTS.md. Narrow savedReportHoursFilterSchema in packages/shared/src/contracts/saved-reports.ts. The service already parses supplied create/update configurations strictly and reads storage through storedSavedReportConfigSchema with a field-level fallback. Reuse it so unrelated selections survive without rewriting rows or accepting obsolete input. Regenerate packages/shared/openapi.json including response schemas using the API build workflow.

### Admin web

Follow apps/admin-web/AGENTS.md and compare with GITiempo.pen Admin Reports V2, especially the numeric columns and total row. Remove the shared desktop/mobile option in ReportsTable.vue, the local enum member in validation/report-view-model.ts and the predicate in lib/report-view-model.ts. Keep inclusive hour thresholds on whole top-level groups.

ReportsTable repeats 110px in column metadata, filter, body and footer. Start at 150px across these locations, accounting for Select trigger, padding and overlay. Check the table minimum width, identity space, horizontal scrolling and mobile overlay before settling on a size. Keep adjustments local.

### Total investigation and coverage

useReportTableTree sums the filtered tree before flattening for collapse. Divide summed billable seconds by summed tracked seconds once, then apply Math.round(share × 100). Zero duration yields null formatted as 0%. A rounded label can differ from the raw ratio used for filtering. Check the underlying seconds and column positions before proposing any arithmetic change.

ReportsTable.spec.ts uses gt0 in both threshold and selected-label tests. Existing mobile and collapse tests need explicit option and footer checks. report-view-model.spec.ts covers group filters, flattening and 3600/5400. The PDF test supplies 0.5 for those same seconds, so its 50% assertion tests formatting only. Add a computed fixture shared across assertions for screen, CSV and PDF. ReportsView exports the full filtered tree with all groups expanded. Shared contract tests cover generic retirement but need explicit Hours cases.

## Risks / Trade-offs

- Old clients submitting gt0 will fail strict validation. Coordinate frontend and API releases and refresh stale clients. Rollback can restore both vocabularies without a migration. Explicitly resaved Any stays Any.
- No failing production dataset establishes an arithmetic defect. Record any reproducible mismatch with filters, hierarchy, raw seconds and screenshots before revisiting semantics.

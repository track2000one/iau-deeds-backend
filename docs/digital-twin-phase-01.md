# IAU Digital Twin — Phase 01 / GIS Foundation

## Scope
Two additive database models and authenticated read-only API. No map images, cadastral survey claims, data seeding, geometry editing, or changes to existing property rows in this phase.

- DigitalTwinMap: campus, source metadata, image dimensions, coordinate space, calibration metadata, publication status.
- DigitalTwinFeature: geometry, status, canonical reference to MosqueBuilding or VacantLand; unregistered feature has neither link.
- The original image coordinate space uses normalized fractions [0,1], x right, y down. WGS84 positions are longitude, latitude. Image coordinates are not GeoJSON compliant geographic positions and must not be used to calculate cadastral area.
- Polygon structural validation is reusable for future write endpoints. Topology, calibration quality and survey accuracy are not established by this validator.
- Existing property references use RESTRICT rather than cascading deletion; future administration must explicitly unlink/archive a feature before removing its linked registry record.
- Existing central_buildings/mosques and vacant_lands read permissions are enforced separately. Draft maps/features are admin-only. No write endpoints are exposed.
- Initial release is limited to 500 features per map and 100 maps per list. Feature overflow returns a visible error.

## Before merge / release
1. Run Prisma validation/generation and full Node test suite.
2. Test additive DDL against a disposable PostgreSQL database with the current schema; execute twice and verify checks, foreign keys and indexes.
3. Verify actual Railway startup command: avoid any unrelated production schema synchronization. Confirm a recent database backup.
4. Verify 401 without auth, 403 without GIS-relevant permissions, published-only visibility, separate module filtering and admin draft visibility.
5. Confirm existing central building, vacant land, deed and asset workflows are unaffected. Verify record counts before/after.
6. Confirm the map API returns an empty list until a real reviewed map is added.

## Next phase
Integrate the map interface in the central building registry. Load the approved C1 source through authenticated storage, preserve its proportions and bind manually reviewed shapes to real record IDs. Calibration and verified GIS measurements remain separate work. No invented boundaries, heights or data.

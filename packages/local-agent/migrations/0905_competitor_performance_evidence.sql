-- Preserve research-only anchors separately from seller catalogue and record
-- explicitly displayed public performance indicators. Unknown is NULL, not zero.
ALTER TABLE own_products ADD COLUMN research_only INTEGER NOT NULL DEFAULT 0 CHECK(research_only IN (0,1));
ALTER TABLE competitor_public_search_observations ADD COLUMN sold_lower_bound INTEGER CHECK(sold_lower_bound IS NULL OR sold_lower_bound>=0);
ALTER TABLE competitor_public_search_observations ADD COLUMN sold_evidence TEXT;
ALTER TABLE competitor_public_search_observations ADD COLUMN rating REAL CHECK(rating IS NULL OR (rating>=0 AND rating<=5));
ALTER TABLE competitor_public_search_observations ADD COLUMN reviews INTEGER CHECK(reviews IS NULL OR reviews>=0);

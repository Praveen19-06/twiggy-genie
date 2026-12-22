import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { pool } from './pool.js';
import { migrate } from './migrate.js';

const here = path.dirname(fileURLToPath(import.meta.url));
function dataFile(name: string) {
  for (const p of [path.join(here, '../../data', name), path.join(here, '../../../data', name)]) {
    try { readFileSync(p); return p; } catch { /* next */ }
  }
  throw new Error(`data/${name} not found`);
}

type R = { id: string; name: string; city: string; cuisine: string; description: string; lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number };
type D = { id: string; restaurant_id: string; name: string; veg_type: string; jain_friendly: boolean; spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number };

/** Upserts the dataset. Ids are kept exactly as given (tests use R001 / D0001). */
export async function seed() {
  await migrate();
  const restaurants: R[] = JSON.parse(readFileSync(dataFile('restaurants.json'), 'utf8'));
  const dishes: D[] = JSON.parse(readFileSync(dataFile('dishes.json'), 'utf8'));
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(
      `INSERT INTO restaurants (id,name,city,cuisine,description,lat,lng,rating,open_hours,is_open,price_band)
       SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(id text,name text,city text,cuisine text,description text,lat float8,lng float8,rating numeric,open_hours text,is_open bool,price_band int2)
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, city=EXCLUDED.city, cuisine=EXCLUDED.cuisine, description=EXCLUDED.description,
         lat=EXCLUDED.lat, lng=EXCLUDED.lng, rating=EXCLUDED.rating, open_hours=EXCLUDED.open_hours, is_open=EXCLUDED.is_open, price_band=EXCLUDED.price_band`,
      [JSON.stringify(restaurants)],
    );
    await c.query(
      `INSERT INTO dishes (id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,price,prep_minutes,rating)
       SELECT x.id,x.restaurant_id,x.name,x.veg_type,x.jain_friendly,x.spice_level,
              ARRAY(SELECT jsonb_array_elements_text(x.allergens)),x.price,x.prep_minutes,x.rating
       FROM jsonb_to_recordset($1::jsonb) AS x(id text,restaurant_id text,name text,veg_type text,jain_friendly bool,spice_level int2,allergens jsonb,price int,prep_minutes int,rating numeric)
       ON CONFLICT (id) DO UPDATE SET restaurant_id=EXCLUDED.restaurant_id, name=EXCLUDED.name, veg_type=EXCLUDED.veg_type, jain_friendly=EXCLUDED.jain_friendly,
         spice_level=EXCLUDED.spice_level, allergens=EXCLUDED.allergens, price=EXCLUDED.price, prep_minutes=EXCLUDED.prep_minutes, rating=EXCLUDED.rating`,
      [JSON.stringify(dishes)],
    );
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
  return { restaurants: restaurants.length, dishes: dishes.length };
}

// Run directly (npm run db:seed or node dist/src/db/seed.js). pathToFileURL keeps this working on Windows too.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seed().then((r) => { console.log('seeded', r); return pool.end(); });
}

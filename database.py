"""Database code. Run "python database.py" once to check the database and create the tables."""
import math
import uuid
from contextlib import contextmanager

import mysql.connector

try:
    from db_config import DB_CONFIG
except ImportError:
    DB_CONFIG = None

# One flight route (ICAO codes in airport.ident) for each of the three levels
ROUTES = [("VVNB", "VVDN"), ("VVDN", "VVTS"), ("VVTS", "VTBS")]

# Game assumption: kg of CO2e per passenger per km (short-haul economy, UK 2026 factor, rounded)
CO2_KG_PER_KM = 0.148


@contextmanager
def cursor():
    """Open a connection, save the changes if everything works, undo them if not."""
    if DB_CONFIG is None:
        raise mysql.connector.Error("db_config.py is missing")
    connection = mysql.connector.connect(connection_timeout=2, **DB_CONFIG)
    try:
        cur = connection.cursor(dictionary=True)
        yield cur
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def create_tables():
    """Add our two tables. The course tables are only read, never changed."""
    with cursor() as cur:
        # A foreign key column must have exactly the same type as airport.ident
        cur.execute("""SELECT column_type AS t, character_set_name AS cs, collation_name AS co
                       FROM information_schema.columns
                       WHERE table_schema = DATABASE() AND table_name = 'airport'
                       AND column_name = 'ident'""")
        ident = cur.fetchone()
        ident_type = f"{ident['t']} CHARACTER SET {ident['cs']} COLLATE {ident['co']}"
        cur.execute("""CREATE TABLE IF NOT EXISTS skyquest_player (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(14) COLLATE utf8mb4_bin NOT NULL UNIQUE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4""")
        cur.execute(f"""CREATE TABLE IF NOT EXISTS skyquest_flight (
            id CHAR(32) PRIMARY KEY,
            player_id INT NULL,
            difficulty VARCHAR(10) NOT NULL,
            started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            finished_at TIMESTAMP NULL,
            origin_ident {ident_type} NULL,
            destination_ident {ident_type} NULL,
            distance_km INT NULL,
            co2_kg DECIMAL(8,1) NULL,
            base_score INT NULL,
            multiplier DECIMAL(3,2) NULL,
            final_score INT NULL,
            coins INT NULL,
            hp INT NULL,
            level INT NULL,
            won BOOLEAN NULL,
            FOREIGN KEY (player_id) REFERENCES skyquest_player(id),
            FOREIGN KEY (origin_ident) REFERENCES airport(ident),
            FOREIGN KEY (destination_ident) REFERENCES airport(ident)
        ) ENGINE=InnoDB""")


def distance_km(a, b):
    """Great-circle (haversine) distance between two airports."""
    lat1, lon1, lat2, lon2 = (math.radians(float(v)) for v in
                              (a["latitude_deg"], a["longitude_deg"], b["latitude_deg"], b["longitude_deg"]))
    h = (math.sin((lat2 - lat1) / 2) ** 2
         + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2)
    return 2 * 6371 * math.asin(math.sqrt(h))


def read_airport(cur, ident):
    cur.execute("""SELECT airport.ident, airport.name, airport.latitude_deg, airport.longitude_deg,
                          country.name AS country
                   FROM airport
                   JOIN country ON airport.iso_country = country.iso_country
                   WHERE airport.ident = %s""", (ident,))
    row = cur.fetchone()
    if row is None:
        raise LookupError(f"Airport {ident} is not in the database")
    return row


def read_routes(cur):
    routes = []
    for level, (start, end) in enumerate(ROUTES, 1):
        a, b = read_airport(cur, start), read_airport(cur, end)
        km = round(distance_km(a, b))
        routes.append({
            "level": level, "distanceKm": km, "co2Kg": round(km * CO2_KG_PER_KM, 1),
            "from": {"ident": a["ident"], "name": a["name"], "country": a["country"]},
            "to": {"ident": b["ident"], "name": b["name"], "country": b["country"]},
        })
    return routes


def get_routes():
    with cursor() as cur:
        return read_routes(cur)


def start_flight(difficulty):
    session_id = uuid.uuid4().hex
    with cursor() as cur:
        cur.execute("INSERT INTO skyquest_flight (id, difficulty) VALUES (%s, %s)",
                    (session_id, difficulty))
    return session_id


def finish_flight(session_id, difficulty, name, game, multiplier, final_score):
    """Save one result. Return it, or None for an unknown session or wrong difficulty."""
    with cursor() as cur:
        # FOR UPDATE locks the row, so one game cannot be saved twice
        cur.execute("SELECT * FROM skyquest_flight WHERE id = %s FOR UPDATE", (session_id,))
        flight = cur.fetchone()
        if flight is None or flight["difficulty"] != difficulty:
            return None
        if flight["finished_at"] is None:
            # The flight covers every leg from level 1 to the level reached
            legs = read_routes(cur)[:game["level"]]
            km = sum(leg["distanceKm"] for leg in legs)
            co2 = round(sum(leg["co2Kg"] for leg in legs), 1)  # same total as on the screen
            cur.execute("INSERT IGNORE INTO skyquest_player (name) VALUES (%s)", (name,))
            cur.execute("SELECT id FROM skyquest_player WHERE name = %s", (name,))
            player_id = cur.fetchone()["id"]
            cur.execute("SELECT MAX(final_score) AS best FROM skyquest_flight WHERE player_id = %s",
                        (player_id,))
            best = cur.fetchone()["best"]
            cur.execute("""UPDATE skyquest_flight SET player_id = %s, finished_at = CURRENT_TIMESTAMP,
                           origin_ident = %s, destination_ident = %s, distance_km = %s, co2_kg = %s,
                           base_score = %s, multiplier = %s, final_score = %s,
                           coins = %s, hp = %s, level = %s, won = %s
                           WHERE id = %s""",
                        (player_id, legs[0]["from"]["ident"], legs[-1]["to"]["ident"], km,
                         co2, game["baseScore"], multiplier, final_score,
                         game["coins"], game["hp"], game["level"], game["won"], session_id))
            is_best = best is None or final_score > best
        else:
            is_best = False  # repeated request: nothing is saved again
        cur.execute("SELECT * FROM skyquest_flight WHERE id = %s", (session_id,))
        row = cur.fetchone()
    return {"baseScore": row["base_score"], "multiplier": float(row["multiplier"]),
            "finalScore": row["final_score"], "difficulty": row["difficulty"],
            "distanceKm": row["distance_km"], "co2Kg": float(row["co2_kg"]),
            "isPersonalBest": is_best}


def top_records():
    """The best flight of each player, highest score first."""
    with cursor() as cur:
        cur.execute("""SELECT p.name, f.final_score AS score, f.difficulty, f.coins, f.hp, f.level, f.won
                       FROM skyquest_flight AS f
                       JOIN skyquest_player AS p ON f.player_id = p.id
                       ORDER BY f.final_score DESC, f.finished_at""")
        best = {}
        for row in cur.fetchall():
            best.setdefault(row["name"], {**row, "won": bool(row["won"])})
    return list(best.values())[:10]


if __name__ == "__main__":
    with cursor() as cur:
        for table in ("airport", "country"):
            cur.execute(f"SHOW CREATE TABLE {table}")
            print(cur.fetchone()["Create Table"], "\n")
    create_tables()
    for route in get_routes():
        print(route["level"], route["from"]["name"], "->", route["to"]["name"],
              route["distanceKm"], "km,", route["co2Kg"], "kg CO2")
    print("Database is ready.")

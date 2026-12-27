# SkyQuest

SkyQuest is a browser-based flight game built with HTML, CSS and JavaScript. An optional Python/Flask backend and MariaDB database provide airport-route information and a shared leaderboard.

## Features

- Three levels with different obstacle difficulty.
- Easy, Normal and Hard modes.
- Keyboard movement and shooting controls.
- Coins, aircraft health, repairs and score calculation.
- Local leaderboard using browser `localStorage` when the backend is unavailable.
- Optional MariaDB-backed flight records and airport routes.

## Project structure

```text
SkyQuest/
├── assets/                 # Image files used by the game
├── database.py             # MariaDB queries and table setup
├── db_config.example.py    # Safe configuration template; no real password
├── game.js                 # Game logic and rendering
├── index.html              # Browser entry point
├── README.md               # Project documentation
├── requirements.txt        # Python dependencies
├── server.py               # Flask web server and API
├── style.css               # Page styling
└── .gitignore               # Excludes local/private files
```

The `assets/` directory must contain these exact lowercase filenames:

```text
blackcloud.png
coin.png
lightning.png
obs1.png
plane.png
rock.png
sun.png
whitecloud.png
```

Filenames are case-sensitive on many web hosts. Keep their spelling and letter case exactly as shown.

## Run the game without the backend

This mode is useful for testing the browser game. Open a terminal in the project directory and run:

```bash
python -m http.server 8000
```

Then open <http://localhost:8000>.

In this mode, the game uses browser `localStorage` for local records. Airport routes and the shared database leaderboard are unavailable.

## Run the full application with MariaDB

### Requirements

- Python 3.10 or newer.
- MariaDB running locally or on a reachable host.
- The course-provided `flight_game` database imported into MariaDB. It must contain the `airport` and `country` tables and the airport records used by the game routes (`VVNB`, `VVDN`, `VVTS` and `VTBS`).

### Setup on Windows PowerShell

Run these commands from the project directory:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item db_config.example.py db_config.py
```

Edit `db_config.py` with your own MariaDB host, port, username, password and database name. **Never commit `db_config.py` or publish its contents.** It is excluded by `.gitignore`.

Create the SkyQuest tables and verify the airport routes:

```powershell
python database.py
```

Start the Flask server:

```powershell
python server.py
```

Open <http://127.0.0.1:5000>.

Keep the terminal running while using the full application. Stop the server with `Ctrl+C`.

### API checks

With Flask and MariaDB running, these endpoints should respond successfully:

- <http://127.0.0.1:5000/api/health>
- <http://127.0.0.1:5000/api/routes>
- <http://127.0.0.1:5000/api/leaderboard>

`/api/health` checks the database connection and route data. `/api/routes` returns the three configured routes. `/api/leaderboard` returns saved player records.

## Hosting on GitHub

GitHub is the place to store and share this repository; GitHub Pages is only a static web host. GitHub Pages can serve the HTML, CSS, JavaScript and images, but it **cannot run this Flask backend or MariaDB database**.

For a GitHub Pages demo, publish the repository root (the folder containing `index.html`) from **Settings → Pages**. The game can still run in local-browser mode, but database routes and the shared leaderboard require the Flask backend and MariaDB to be hosted separately.

## Controls

- Move: `W`, `A`, `S`, `D` or arrow keys.
- Shoot: `Space` or left-click during flight (costs one coin).
- Start or advance: `Enter` or `Space`.
- Leaderboard: `L` from the menu or level-complete screen.
- Return to menu: `Esc`.

## Before publishing

- Confirm every required image exists in `assets/` with the exact filename and case listed above.
- Confirm `db_config.py`, `.venv/`, `__pycache__/` and IDE settings are not included in the commit.
- Do not commit database passwords, private database dumps or local environment files.
- Check the licence and attribution requirements for every image used in the project.

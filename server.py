"""SkyQuest backend: run "python server.py", then open http://127.0.0.1:5000"""
import math

import mysql.connector
from flask import Flask, jsonify, request, send_from_directory

import database

app = Flask(__name__, static_folder=None)

MULTIPLIERS = {"easy": 0.8, "normal": 1.0, "hard": 1.5}
MAX_NUMBER = 100000  # simple upper limit for numbers sent by the browser

def error(message, status=400):
    return jsonify({"error": message}), status


def read_json():
    """Return the JSON object in the request, or an empty dict if it is invalid."""
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def valid_difficulty(value):
    return isinstance(value, str) and value in MULTIPLIERS


def valid_number(value):
    # type() is used so that true/false are not accepted as numbers
    return type(value) is int and 0 <= value <= MAX_NUMBER


# ---------- Web page files (only these, so server.py itself is not public) ----------
@app.get("/")
def home():
    return send_from_directory(app.root_path, "index.html")


@app.get("/<any('game.js', 'style.css'):filename>")
def page_file(filename):
    return send_from_directory(app.root_path, filename)


@app.get("/assets/<path:filename>")
def asset(filename):
    return send_from_directory(app.root_path + "/assets", filename)


@app.errorhandler(mysql.connector.Error)
@app.errorhandler(LookupError)
def database_error(problem):
    app.logger.error("Database problem: %s", problem)  # details stay in the terminal
    return error("database is not available", 503)


# ---------- API ----------
@app.get("/api/health")
def health():
    database.get_routes()  # answers 503 if the database does not work
    return jsonify({"status": "ok", "database": "ok"})


@app.get("/api/routes")
def routes():
    return jsonify({"routes": database.get_routes()})


@app.post("/api/game/start")
def start_game():
    difficulty = read_json().get("difficulty")
    if not valid_difficulty(difficulty):
        return error("difficulty must be easy, normal or hard")

    session_id = database.start_flight(difficulty)
    return jsonify({"sessionId": session_id, "difficulty": difficulty,
                    "multiplier": MULTIPLIERS[difficulty]}), 201


@app.post("/api/game/finish")
def finish_game():
    data = read_json()
    session_id = data.get("sessionId")
    if not isinstance(session_id, str) or len(session_id) != 32 or not session_id.isalnum() or not session_id.isascii():
        return error("unknown game session", 404)

    difficulty = data.get("difficulty")
    if not valid_difficulty(difficulty):
        return error("difficulty must be easy, normal or hard")

    name = data.get("name")
    name = name.strip().upper()[:14] if isinstance(name, str) else ""
    if not name:
        return error("name is required")

    numbers = ("baseScore", "coins", "hp", "level")
    if not all(valid_number(data.get(key)) for key in numbers):
        return error("baseScore, coins, hp and level must be whole numbers from 0 to 100000")
    if data["hp"] > 100 or not 1 <= data["level"] <= 3 or not isinstance(data.get("won"), bool):
        return error("hp, level or won is not valid")

    multiplier = MULTIPLIERS[difficulty]
    # Same rounding as Math.round() in JavaScript
    final_score = math.floor(data["baseScore"] * multiplier + 0.5)
    result = database.finish_flight(session_id, difficulty, name, data, multiplier, final_score)
    if result is None:
        return error("unknown game session or different difficulty", 404)
    return jsonify(result)


@app.get("/api/leaderboard")
def leaderboard():
    return jsonify({"storage": "database", "entries": database.top_records()})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000)

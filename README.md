# Switch Trainer – FIFA defensive cursor drill

A browser drill for practising **fast player switching on defence**, the skill that decides most goals conceded in FIFA / EA FC. Plug in a PS4, PS5, Xbox or PC controller, and switch your cursor to the highlighted defender as quickly as you can, round after round.

**▶ Play it here: https://hamhoum10.github.io/fifa-switch-trainer/**

![Drill in progress](docs/screenshots/drill.jpg)

## How it works

1. A random attacking scene appears on half a pitch: the ball carrier drives at your goal and your back line drops.
2. You control the player under the **blue arrow**.
3. Switch to the defender in the **yellow "SWITCH" ring** before the timer runs out.
4. Your time, number of switches and score are recorded for every round.

Switching works like in the game:

| Action | PlayStation | Xbox | Keyboard |
|---|---|---|---|
| Switch to the player closest to the ball (press again quickly to cycle) | L1 | LB | Q |
| Switch by direction | Right stick flick | Right stick flick | Arrow keys |
| Move the controlled player | Left stick | Left stick | W A S D |
| Start / confirm | ✕ | A | Space |
| Pause | OPTIONS | MENU | Esc |

## Controller support

The app uses the browser Gamepad API and detects the controller type automatically:

- **PS5 DualSense** and **PS4 DualShock 4** (USB or Bluetooth)
- **Xbox One / Series** controllers
- Generic **PC gamepads** (XInput or standard mapping)

Button labels on screen change to match your controller. Supported controllers vibrate when you hit the target.

> Browsers only reveal a controller after you **press a button** on it once the page is open. Chrome or Edge give the best support.

![Menu with controller and drill settings](docs/screenshots/menu.jpg)

## Drill settings

- **Switch method**: both, right-stick flick only, or L1 / LB only
- **Target player**: closest to the ball, goal-side of the ball, random defender, or mixed
- **Difficulty**: easy (4 defenders, slow), normal (6), hard (8, fast)
- **Time limit**: 1.5 s, 2.5 s or 4 s
- **Rounds**: 10, 20 or 40

## Results

At the end of a drill you get your score, average and best switch time, hit rate, time to first input, switches per hit, and a bar for every round. Your best result for each combination of settings is saved in the browser.

![Results screen](docs/screenshots/results.jpg)

## Run locally

No build step: it's plain HTML, CSS and JavaScript.

```bash
git clone https://github.com/hamhoum10/fifa-switch-trainer.git
cd fifa-switch-trainer
python -m http.server 5173
```

Then open http://localhost:5173.

## Project structure

```
index.html          page layout: menu, HUD, pause and results screens
css/style.css       styling
js/controller.js    controller detection (PS4 / PS5 / Xbox / PC) and input
js/game.js          pitch, scenario generation, switching logic, rendering
js/main.js          rounds, scoring, results and saved bests
```

## Roadmap

- Real defensive scenarios (through balls, cut-backs) where the right switch depends on the pass
- A mode that judges your switch choice instead of giving a fixed target
- Progress charts across sessions
- Stick sensitivity settings

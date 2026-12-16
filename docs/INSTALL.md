# Install on a new computer

Step by step, for a computer with nothing installed. Pick **one** of the two options. Docker is the simplest.

The first start takes several minutes: it downloads about 400 MB of public tracking data and builds the app. Later starts take seconds.

## Option A: Docker (recommended)

1. **Install Docker Desktop** from <https://www.docker.com/products/docker-desktop/> and open it. Wait until it says the engine is running.
2. **Download the project.** On <https://github.com/jmsanz1/BeforetheBounce>, click the green **Code** button, then **Download ZIP**, and unzip it.
3. **Open a terminal in the project folder.**
   - Windows: open the unzipped `BeforetheBounce` folder, click the address bar, type `powershell` and press Enter.
   - Mac: open Terminal, type `cd `, drag the folder onto the window and press Enter.
4. **Build and start the app:**

   ```bash
   docker build -t before-the-bounce .
   docker run --rm -p 8000:8000 before-the-bounce
   ```

5. **Open <http://127.0.0.1:8000>** in a browser.

To stop it, press `Ctrl+C` in the terminal. To start it again later, run only the `docker run` line.

## Option B: without Docker

### 1. Install four programs

| Program | Version | Download | Note |
|---|---|---|---|
| Python | 3.11 or newer | <https://www.python.org/downloads/> | On Windows, tick **Add python.exe to PATH** on the first screen of the installer |
| Node.js | 24 or newer | <https://nodejs.org/> | Default options |
| Git | any | <https://git-scm.com/downloads> | Default options |
| Git LFS | any | <https://git-lfs.com/> | Included in Git for Windows; on Mac, `brew install git-lfs` |

Close and reopen the terminal after installing, then switch Git LFS on once:

```bash
git lfs install
```

Check that everything is found (each line should print a version):

```bash
python --version
node --version
git --version
git lfs version
```

On Mac, use `python3` wherever this guide says `python`.

### 2. Download the project

```bash
git clone https://github.com/jmsanz1/BeforetheBounce.git
cd BeforetheBounce
```

### 3. Start it

```bash
python run.py
```

It installs the Python packages, downloads the SkillCorner open data into `data/`, prepares the caches, builds the web app and starts the server. When it prints the address, open <http://127.0.0.1:8000>.

To stop it, press `Ctrl+C`. To start it again later, run `python run.py` from the same folder; finished steps are skipped.

## If something fails

- **`python` is not recognized** (Windows): reinstall Python with **Add python.exe to PATH** ticked, or use `py run.py`.
- **The dataset is incomplete** or the tracking files are tiny: run `git lfs install`, delete the `data/opendata-basketball` folder and run `python run.py` again.
- **Port 8000 is busy**: `python run.py --port 8010`, then open <http://127.0.0.1:8010>.
- **Docker says it cannot connect**: open Docker Desktop and wait for the engine to start.

`python run.py --help` lists every option. [USAGE.md](USAGE.md) explains the interface.

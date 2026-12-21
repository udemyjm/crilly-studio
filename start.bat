@echo off
cd /d "%~dp0"
if not exist .venv (
  python -m venv .venv || goto :error
)
call .venv\Scripts\activate.bat
python -m pip install -q --upgrade pip
pip install -q -r requirements.txt || goto :error
python run.py
goto :eof
:error
echo Installation impossible : verifiez que Python 3.10+ est installe.
pause

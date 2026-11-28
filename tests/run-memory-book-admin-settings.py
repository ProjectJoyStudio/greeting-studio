"""Run only on an explicitly supplied disposable PostgreSQL database."""
import os
from pathlib import Path
import subprocess
if os.environ.get('MEMORY_BOOK_ISOLATED_TEST') != 'yes':
    raise SystemExit('Set MEMORY_BOOK_ISOLATED_TEST=yes and TEST_DATABASE_URL for a disposable database')
url = os.environ['TEST_DATABASE_URL']
root = Path(__file__).resolve().parent.parent
fixture = (root / 'tests/sql/memory-book-admin-settings.sql').read_text()
marker = '-- Load the admin_save_memory_book_* function definitions from migrations 0024 and 0026 here before running the assertions.'
first = (root / 'drizzle/migrations/0024_memory_book_admin_support.sql').read_text()
functions = first[first.index('CREATE FUNCTION public.admin_save_memory_book_tariffs'):]
functions += '\n' + (root / 'drizzle/migrations/0026_memory_book_generation_tariff.sql').read_text()
subprocess.run(['psql', url, '-X', '-v', 'ON_ERROR_STOP=1'], input=fixture.replace(marker, functions), text=True, check=True)

"""Browser tests. Start dev/serve.ts with TEST_DB first. No external network is needed (MangaDex will error, on purpose)."""
import json, sys, time
from playwright.sync_api import sync_playwright

B = 'http://localhost:4173'
results, errors = [], []

def check(name, fn):
    try:
        fn(); results.append(('PASS', name))
    except Exception as e:
        results.append(('FAIL', f'{name}: {str(e)[:700]}'))

def has(page, text): page.get_by_text(text, exact=False).first.wait_for(timeout=6000)
def go(page, path): page.goto(B + path); page.locator('main, [data-testid=page-indicator]').first.wait_for()

with sync_playwright() as p:
    br = p.chromium.launch()
    ctx = br.new_context(viewport={'width': 1280, 'height': 850}, accept_downloads=True)
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('dialog', lambda d: d.accept('My picks') if d.type == 'prompt' else d.accept())

    def home():
        go(pg, '/'); has(pg, 'The Paper Garden'); has(pg, 'sample content')
    check('homepage loads with labelled sample content', home)
    def source_error():
        has(pg, 'Some sources did not respond')
    check('unreachable source reports an error without crashing', source_error)
    def nav():
        for label in ['Discover', 'Browse All', 'My Library', 'Continue Reading', 'Favorites', 'Reading Lists', 'History', 'Recommendations', 'Statistics', 'Downloads', 'Notifications', 'Sources', 'Settings', 'Home']:
            pg.get_by_role('navigation', name='Main').get_by_role('link', name=label).click()
            pg.locator('main h1, main h2').first.wait_for()
    check('all 14 navigation sections open', nav)
    def search():
        go(pg, '/browse'); pg.get_by_label('Search', exact=True).fill('lantern'); pg.get_by_role('button', name='Search', exact=True).click()
        has(pg, '1 titles'); has(pg, 'Lantern Road')
    check('search', search)
    def filters():
        go(pg, '/browse'); pg.get_by_role('button', name='Romance', exact=True).click()
        pg.get_by_role('button', name='completed', exact=True).click(); has(pg, '1 titles'); has(pg, 'A Second Spring')
        pg.get_by_role('button', name='Drama', exact=True).click(); pg.get_by_role('button', name='Drama', exact=True).click(); has(pg, 'Nothing matches')
    check('combined include/exclude filters', filters)
    def title():
        go(pg, '/title/sample%3Apaper-garden'); has(pg, 'Petalfold Samples'); has(pg, 'Chapters (6)')
    check('title page metadata and chapters', title)
    def fav():
        pg.get_by_role('button', name='♡ Favorite').click(); pg.get_by_label('Reading status').select_option('plan')
        time.sleep(.5); pg.reload(); has(pg, '♥ Favorited')
        assert pg.get_by_label('Reading status').input_value() == 'plan'
        pg.get_by_role('button', name='+ New list').click(); go(pg, '/lists'); has(pg, 'My picks (1)')
        go(pg, '/library'); has(pg, 'Plan to Read (1)')
    check('favorite, status and list persist as guest', fav)
    def reader():
        go(pg, '/title/sample%3Apaper-garden'); pg.get_by_role('button', name='Start reading').click()
        has(pg, '1 / 4'); time.sleep(.5)
        pg.locator('img[alt="Page 3"]').evaluate('e => e.scrollIntoView()'); has(pg, '3 / 4'); time.sleep(.6)
        go(pg, '/statistics'); assert pg.locator('[data-stat="Chapters read"]').inner_text() == '0', 'partial read counted'
        go(pg, '/continue'); has(pg, 'page 3 of 4'); pg.get_by_role('link', name='Resume').click(); has(pg, '3 / 4')
        time.sleep(.8)
        top = pg.locator('img[alt="Page 3"]').bounding_box()['y']
        assert abs(top) < 80, f'page 3 not restored on screen (y={top})'
    check('progress saved; resume restores exact page', reader)
    def complete():
        pg.mouse.wheel(0, 20000); has(pg, '4 / 4'); time.sleep(.6)
        pg.get_by_role('button', name='Next ch.').click(); has(pg, 'Ch. 2'); has(pg, '1 / 4'); time.sleep(.6)
        go(pg, '/continue'); has(pg, 'Chapter 2 · page 1')
        go(pg, '/statistics'); assert pg.locator('[data-stat="Chapters read"]').inner_text() == '1'
        go(pg, '/history'); has(pg, 'chapter 1')
    check('finishing a chapter counts once; next chapter works', complete)
    def paged():
        go(pg, '/settings'); pg.get_by_label('Reading mode').select_option('paged'); pg.get_by_label('Direction').select_option('rtl'); time.sleep(.4)
        go(pg, '/title/sample%3Alantern-road'); pg.get_by_role('button', name='Start reading').click(); has(pg, '1 / 4'); time.sleep(.5)
        pg.keyboard.press('ArrowLeft'); has(pg, '2 / 4'); pg.keyboard.press('ArrowRight'); has(pg, '1 / 4')
        go(pg, '/settings'); pg.get_by_label('Reading mode').select_option('vertical'); pg.get_by_label('Direction').select_option('ltr'); time.sleep(.4)
    check('paged right-to-left keyboard navigation', paged)
    def downloads():
        go(pg, '/title/sample%3Atea-duchess'); pg.get_by_label('Select chapter 1', exact=True).check(); pg.get_by_role('button', name='Download selected (1)').click(); has(pg, 'Added to Downloads')
        go(pg, '/downloads'); has(pg, 'done 4/4'); go(pg, '/notifications'); has(pg, 'Downloaded Tea with the Duchess')
    check('permitted download completes and notifies', downloads)
    def offline():
        go(pg, '/'); pg.evaluate('navigator.serviceWorker.ready'); pg.reload(); time.sleep(1); ctx.set_offline(True)
        try:
            pg.goto(B + '/library'); has(pg, 'You are offline'); has(pg, 'The Paper Garden')
            pg.get_by_role('navigation', name='Main').get_by_role('link', name='Downloads').click(); pg.get_by_role('link', name='Read', exact=True).click(); has(pg, '1 / 4')
            assert pg.locator('img[alt="Page 1"]').get_attribute('src').startswith('blob:')
        finally: ctx.set_offline(False)
    check('offline library and downloaded chapter', offline)
    def content():
        go(pg, '/settings'); pg.get_by_label('Excluded tags (comma separated)').fill('Royalty'); pg.get_by_label('Display name').click(); time.sleep(.4)
        go(pg, '/browse?q=%7B%7D'); has(pg, 'Lantern Road'); assert pg.get_by_role('heading', name='Tea with the Duchess').count() == 0
        go(pg, '/settings'); pg.get_by_label('Excluded tags (comma separated)').fill(''); pg.get_by_label('Display name').click(); time.sleep(.3)
    check('content filter excludes tags', content)
    def export():
        go(pg, '/settings')
        with pg.expect_download() as d: pg.get_by_role('button', name='Export JSON').click()
        data = json.load(open(d.value.path())); assert data['library']['sample:paper-garden']['favorite']
        with pg.expect_download() as d: pg.get_by_role('button', name='Export CSV').click()
        assert 'The Paper Garden' in open(d.value.path()).read()
    check('JSON and CSV export', export)

    email = f'reader{int(time.time())}@example.test'
    def register():
        go(pg, '/settings'); pg.get_by_label('Email').fill(email); pg.get_by_label('Password', exact=True).fill('correct-horse')
        pg.get_by_role('button', name='Create account').click(); has(pg, 'Guest data was found')
        pg.get_by_role('button', name='Move it into my account').first.click(); has(pg, 'Sync: idle')
        pg.get_by_text('Guest data was found').first.wait_for(state='detached', timeout=8000)
    check('register and migrate guest data (test backend)', register)
    other = br.new_context(viewport={'width': 1280, 'height': 850}); o = other.new_page(); o.on('pageerror', lambda e: errors.append(str(e)))
    def second_device():
        go(o, '/settings'); o.get_by_label('Email').fill(email); o.get_by_label('Password', exact=True).fill('correct-horse')
        o.get_by_role('button', name='Log in').click(); has(o, 'Sync: idle')
        go(o, '/favorites'); has(o, 'The Paper Garden'); go(o, '/lists'); has(o, 'My picks (1)')
        go(o, '/statistics'); assert o.locator('[data-stat="Chapters read"]').inner_text() == '1'
        go(o, '/continue'); has(o, 'Chapter 2')
    check('second device receives synced library, progress, lists, stats', second_device)
    def logout():
        go(pg, '/settings'); pg.get_by_role('button', name='Log out').click(); has(pg, 'Create account')
        go(pg, '/favorites'); has(pg, 'Nothing here yet')
    check('logout hides account data on shared device', logout)

    mob = br.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True); m = mob.new_page(); m.on('pageerror', lambda e: errors.append(str(e)))
    def mobile():
        bad = []
        for path in ['/', '/browse', '/title/sample%3Apaper-garden', '/library', '/statistics', '/settings', '/sources', '/downloads', '/lists']:
            go(m, path); time.sleep(.6)
            w = m.evaluate('document.documentElement.scrollWidth')
            if w > 391: bad.append(f'{path}={w}')
        assert not bad, f'horizontal overflow {bad}'
        m.get_by_role('button', name='More').click(); m.get_by_role('link', name='Statistics').last.click(); has(m, 'Reading calendar')
    check('mobile layouts and More menu', mobile)

    go(m, '/'); time.sleep(1); m.screenshot(path='/tmp/m-home.png')
    go(m, '/title/sample%3Asecond-spring'); time.sleep(1); m.screenshot(path='/tmp/m-title.png')
    pg.emulate_media(color_scheme='light'); go(pg, '/'); time.sleep(1); pg.screenshot(path='/tmp/d-home.png')
    br.close()

for r in results: print(*r)
print(f"{sum(r[0]=='PASS' for r in results)}/{len(results)} passed; page errors: {errors[:5]}")
sys.exit(any(r[0] == 'FAIL' for r in results) or bool(errors))

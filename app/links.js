import pkg from '../package.json' with { type: 'json' }

// 저장소 주소는 package.json의 repository 한 곳에만 적는다. 업데이트도 이 저장소의 릴리스에서 받는다.
export const SOURCE_URL = pkg.repository.url.replace(/\.git$/, '')
export const FEEDBACK_EMAIL = 'daniel@udit.cc'
// 주소가 정해지기 전에는 비워 둔다. 비어 있으면 화면에 링크가 나오지 않는다.
export const SPONSOR_URL = ''

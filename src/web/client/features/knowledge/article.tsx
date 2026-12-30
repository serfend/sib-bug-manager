import { useState } from 'react'
import { BookCheck, ChevronDown, ChevronUp, Sparkles } from 'lucide-react'
import { stamp } from '../../core/time'
import { sectionLabels, type Article, type Section } from './use-index'

const sections = Object.keys(sectionLabels) as Section[]

export function articleText(article?: Article) {
  if (!article || article.stale) return ''
  return sections.flatMap(key => {
    const section = article.sections[key]
    return section ? [sectionLabels[key] + '：' + section.text] : []
  }).join('\n')
}

export function KnowledgeArticle({ article, search }: { article: Article; search: (term: string) => void }) {
  const [expanded, expand] = useState<Section>()
  return <section className="kb-article" aria-label="知识提炼">
    <div className="kb-article-head"><Sparkles size={16} /><h3>知识提炼</h3>
      <small>{article.stale ? '来源已变更，待更新' : '模型生成 · ' + stamp(article.updated)}</small>
    </div>
    <div className="kb-keywords">{article.keywords.map(word =>
      <button key={word} onClick={() => search(word)} title={'搜索“' + word + '”'}>{word}</button>)}</div>
    {sections.map(key => {
      const section = article.sections[key]
      if (!section) return null
      const active = expanded === key
      return <div className="kb-fact" key={key}>
        <div><strong>{sectionLabels[key]}</strong>
          <button aria-expanded={active} aria-label={sectionLabels[key] + '依据'} onClick={() => expand(active ? undefined : key)}>
            <BookCheck size={13} />{section.refs.length} 条依据{active ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>
        <div>{section.text}</div>
        {active && <div className="kb-citations">
          {article.evidence.filter(row => section.refs.includes(row.id)).map(row =>
            <div key={row.id}>
              <strong>{row.code} · {row.type}</strong><small>{stamp(row.time)}</small>
              <div>{row.text}{row.truncated && '…'}</div>
            </div>)}
        </div>}
      </div>
    })}
    {article.partial && <small>历史较长，仅提炼了部分记录</small>}
  </section>
}

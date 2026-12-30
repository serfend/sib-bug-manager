import './chunk-skeleton.css'

type Layout = 'table' | 'directory' | 'projects' | 'report' | 'chat' | 'feed' | 'form' | 'people' | 'tool'

function Toolbar() {
  return <div className="sk-toolbar"><i /><i /><i /></div>
}

function Rows() {
  return <div className="sk-table">
    {Array.from({ length: 9 }, (_, index) =>
      <div key={index}><i /><i /><i /><i /><i /></div>)}
  </div>
}

function People({ count }: { count: number }) {
  return <div className="sk-people">
    {Array.from({ length: count }, (_, index) =>
      <div key={index}><i className="sk-avatar" /><div><i /><i /></div></div>)}
  </div>
}

function Content({ layout }: { layout: Layout }) {
  switch (layout) {
    case 'chat':
      return <div className="sk-chat">
        <div><i className="sk-label" /><i className="sk-field" /><People count={8} /></div>
        <div className="sk-thread">
          <People count={1} />
          <div className="sk-messages"><i /><i /><i /><i /></div>
          <i className="sk-compose" />
        </div>
      </div>
    case 'feed':
      return <div className="sk-feed">
        <i className="sk-cover" />
        <div className="sk-split"><div><Toolbar /><People count={4} /></div><People count={6} /></div>
      </div>
    case 'projects':
      return <div className="sk-split sk-projects">
        <div><Toolbar /><div className="sk-map"><i /><i /><i /><i /><i /></div></div>
        <div><i className="sk-label" /><People count={4} /></div>
      </div>
    case 'directory':
      return <div className="sk-split sk-directory">
        <div><i className="sk-field" /><People count={7} /></div>
        <div><Toolbar /><Rows /></div>
      </div>
    case 'report':
      return <>
        <Toolbar />
        <div className="sk-metrics">
          {[0, 1, 2, 3].map(index => <div key={index}><i /><i /></div>)}
        </div>
        <div className="sk-chart">
          {[38, 61, 47, 73, 52, 40, 65, 83, 57, 76, 69, 90].map(height =>
            <i key={height} style={{ height: height + '%' }} />)}
        </div>
        <Rows />
      </>
    case 'form':
      return <div className="sk-form">
        <div className="sk-form-nav"><i /><i /><i /><i /><i /><i /></div>
        {Array.from({ length: 6 }, (_, index) =>
          <div key={index}><i className="sk-label" /><i className="sk-field" /></div>)}
      </div>
    case 'people':
      return <><i className="sk-field" /><People count={5} /><i className="sk-field" /></>
    case 'tool':
      return <div className="sk-tool"><i className="sk-label" /><i className="sk-field" /></div>
    case 'table':
      return <><Toolbar /><Rows /></>
  }
}

export function ChunkSkeleton({ label, layout = 'table', embedded }: {
  label: string; layout?: Layout; embedded?: boolean
}) {
  const heading = !embedded && ['table', 'directory', 'projects', 'report'].includes(layout)
  return <div className="chunk-skeleton" role="status" aria-label={'正在加载' + label + '…'} aria-busy="true">
    <div aria-hidden="true">
      {heading && <div className="heading sk-heading"><i /><i /></div>}
      <Content layout={layout} />
    </div>
  </div>
}

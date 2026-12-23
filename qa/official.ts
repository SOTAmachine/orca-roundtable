// Isolated response set for an invented release. Every version, commit, date and asset here is synthetic
// and agrees with the invented meetings in the example files.
export const commit='3ac91e7d5b20f8846e1c7a90d2b5f6340c8e9a17'
export function officialResponses(version='0.3.6',listed=version,published='2026-12-18T04:22:00Z'){
  const tag='v'+version,api='https://api.github.com/repos/SOTAmachine/orca-roundtable'
  const raw='https://raw.githubusercontent.com/',base=raw+'stablyai/orca-community-plugins/main/'
  const plugin='sotamachine.roundtable',repo='sotamachine/orca-roundtable'
  const catalog={version:listed,commit,minimumOrca:'1.2.40',repository:'https://github.com/SOTAmachine/orca-roundtable',
    updatedAt:'2026-12-17T20:19:33-08:00'}
  return {
    [api+'/releases/latest']:{tag_name:tag,draft:false,prerelease:false,published_at:published,
      html_url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/'+tag,
      assets:[{name:'example.zip',digest:'sha256:'+'a'.repeat(64)}]},
    [base+'orca-catalog.json']:{plugins:[{id:plugin,releases:[catalog]}]},
    [api+'/git/ref/tags/'+tag]:{ref:'refs/tags/'+tag,object:{type:'commit',sha:commit}},
    [base+'releases.lock.json']:{[plugin+'@'+listed]:{commit,firstSeen:'2026-12-18T04:49:37.410Z'}},
    [base+'status.json']:{statusVersion:1,repos:{[repo]:{state:'listed',ref:'refs/tags/'+repo+'/'+listed,plugins:[plugin]}}},
    [raw+'SOTAmachine/orca-roundtable/'+commit+'/orca-plugin.json']:{manifestVersion:2,id:'roundtable',version,engines:{orca:'>=1.2.40'}}
  }
}

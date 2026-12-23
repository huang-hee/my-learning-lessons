const versions = ['v1', 'draft', 'draft', 'v2'];
for (const version of versions) {
  if (version === 'draft') {
    versions.splice(versions.indexOf(version), 1);
  }
}
console.log(versions);

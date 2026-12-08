// The contrib Telephone module, which Drupal 12 uses instead of the removed
// core module, only accepts numbers with a country code.
const value = '+1-800-444-4444';
export const edit = (cy) => {
  cy.findByLabelText('Canvas Telephone').as('telephone');
  cy.get('@telephone').should('have.value', '');
  cy.get('@telephone').type(value);
  cy.get('@telephone').should('have.value', value);
};
export const assertData = (response) => {
  // The contrib Telephone module adds an e164 property, so JSON:API returns
  // an object instead of a string.
  const telephone = response.attributes.field_cvt_telephone;
  expect(typeof telephone === 'string' ? telephone : telephone.value).to.equal(
    value,
  );
};

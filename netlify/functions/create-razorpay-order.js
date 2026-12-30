// The app accepts new payments through Cashfree only.
exports.handler = async () => ({statusCode:410,body:'Legacy checkout retired'});

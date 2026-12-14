// Official Meta EUR rate cards, verified 2026-12-14.
// List SHA256 c7783cc2cd1b7455912b8ba02b0f2a1059898a3c475424bc956b5d2c5fb760e3
// Tiers SHA256 1b61929b2a6aa089f82d23fb0e9b23519399fd60e5384b6519e2b327d5c075e0
// Quarter expiry prevents silently reusing rates after a potential change.
export const DEFAULT_WHATSAPP_RATE_CARDS = {
  "cards": [
    {
      "from": "2026-10-01",
      "through": "2026-12-31",
      "currency": "EUR",
      "source": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing",
      "verifiedOn": "2026-12-14",
      "markets": [
        {
          "name": "Argentina",
          "countries": [
            "AR"
          ],
          "rates": {
            "MARKETING": 0.0512,
            "UTILITY": 0.0216,
            "AUTHENTICATION": 0.0216,
            "SERVICE": 0.0216
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0216
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0205
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0194
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 15000000,
                "rate": 0.0184
              },
              {
                "fromInclusive": 15000001,
                "toInclusive": 30000000,
                "rate": 0.0173
              },
              {
                "fromInclusive": 30000001,
                "toInclusive": null,
                "rate": 0.0162
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 120000,
                "rate": 0.0216
              },
              {
                "fromInclusive": 120001,
                "toInclusive": 400000,
                "rate": 0.0205
              },
              {
                "fromInclusive": 400001,
                "toInclusive": 1000000,
                "rate": 0.0194
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 5000000,
                "rate": 0.0184
              },
              {
                "fromInclusive": 5000001,
                "toInclusive": 10000000,
                "rate": 0.0173
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": null,
                "rate": 0.0162
              }
            ]
          }
        },
        {
          "name": "Bangladesh",
          "countries": [
            "BD"
          ],
          "rates": {
            "MARKETING": 0.0606,
            "UTILITY": 0.0031,
            "AUTHENTICATION": 0.0031,
            "AUTHENTICATION_INTERNATIONAL": 0.0799,
            "SERVICE": 0.0031
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 150000,
                "rate": 0.0031
              },
              {
                "fromInclusive": 150001,
                "toInclusive": 1000000,
                "rate": 0.0029
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4000000,
                "rate": 0.0028
              },
              {
                "fromInclusive": 4000001,
                "toInclusive": 25000000,
                "rate": 0.0026
              },
              {
                "fromInclusive": 25000001,
                "toInclusive": 50000000,
                "rate": 0.0025
              },
              {
                "fromInclusive": 50000001,
                "toInclusive": null,
                "rate": 0.0023
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0031
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.0029
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.0028
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.0026
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0025
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.0023
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0799
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.0759
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.0719
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.0679
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0639
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.0599
              }
            ]
          }
        },
        {
          "name": "Brazil",
          "countries": [
            "BR"
          ],
          "rates": {
            "MARKETING": 0.0518,
            "UTILITY": 0.0056,
            "AUTHENTICATION": 0.0056,
            "SERVICE": 0.0056
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 250000,
                "rate": 0.0056
              },
              {
                "fromInclusive": 250001,
                "toInclusive": 2000000,
                "rate": 0.0053
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 17000000,
                "rate": 0.005
              },
              {
                "fromInclusive": 17000001,
                "toInclusive": 35000000,
                "rate": 0.0048
              },
              {
                "fromInclusive": 35000001,
                "toInclusive": 70000000,
                "rate": 0.0045
              },
              {
                "fromInclusive": 70000001,
                "toInclusive": null,
                "rate": 0.0042
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 500000,
                "rate": 0.0056
              },
              {
                "fromInclusive": 500001,
                "toInclusive": 3000000,
                "rate": 0.0053
              },
              {
                "fromInclusive": 3000001,
                "toInclusive": 5250000,
                "rate": 0.005
              },
              {
                "fromInclusive": 5250001,
                "toInclusive": 10000000,
                "rate": 0.0048
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0045
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.0042
              }
            ]
          }
        },
        {
          "name": "Chile",
          "countries": [
            "CL"
          ],
          "rates": {
            "MARKETING": 0.0736,
            "UTILITY": 0.0166,
            "AUTHENTICATION": 0.0166,
            "SERVICE": 0.0166
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0166
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0158
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0149
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 15000000,
                "rate": 0.0141
              },
              {
                "fromInclusive": 15000001,
                "toInclusive": 30000000,
                "rate": 0.0133
              },
              {
                "fromInclusive": 30000001,
                "toInclusive": null,
                "rate": 0.0125
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 120000,
                "rate": 0.0166
              },
              {
                "fromInclusive": 120001,
                "toInclusive": 400000,
                "rate": 0.0158
              },
              {
                "fromInclusive": 400001,
                "toInclusive": 1000000,
                "rate": 0.0149
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 5000000,
                "rate": 0.0141
              },
              {
                "fromInclusive": 5000001,
                "toInclusive": 10000000,
                "rate": 0.0133
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": null,
                "rate": 0.0125
              }
            ]
          }
        },
        {
          "name": "Colombia",
          "countries": [
            "CO"
          ],
          "rates": {
            "MARKETING": 0.0104,
            "UTILITY": 0.0008,
            "AUTHENTICATION": 0.0008,
            "SERVICE": 0.0008
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0008
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0008
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0007
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 15000000,
                "rate": 0.0007
              },
              {
                "fromInclusive": 15000001,
                "toInclusive": 30000000,
                "rate": 0.0006
              },
              {
                "fromInclusive": 30000001,
                "toInclusive": null,
                "rate": 0.0006
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 120000,
                "rate": 0.0008
              },
              {
                "fromInclusive": 120001,
                "toInclusive": 400000,
                "rate": 0.0008
              },
              {
                "fromInclusive": 400001,
                "toInclusive": 1000000,
                "rate": 0.0007
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 5000000,
                "rate": 0.0007
              },
              {
                "fromInclusive": 5000001,
                "toInclusive": 10000000,
                "rate": 0.0006
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": null,
                "rate": 0.0006
              }
            ]
          }
        },
        {
          "name": "Egypt",
          "countries": [
            "EG"
          ],
          "rates": {
            "MARKETING": 0.0533,
            "UTILITY": 0.003,
            "AUTHENTICATION": 0.003,
            "AUTHENTICATION_INTERNATIONAL": 0.0538,
            "SERVICE": 0.003
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.003
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0029
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0027
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0026
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0024
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0023
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.003
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0029
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0027
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0026
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0024
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0023
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0538
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0511
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0484
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0457
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.043
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0404
              }
            ]
          }
        },
        {
          "name": "France",
          "countries": [
            "FR"
          ],
          "rates": {
            "MARKETING": 0.0712,
            "UTILITY": 0.0248,
            "AUTHENTICATION": 0.0248,
            "SERVICE": 0.0248
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0248
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0236
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0223
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0211
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0198
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0186
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0248
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0236
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0223
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0211
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0198
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0186
              }
            ]
          }
        },
        {
          "name": "Germany",
          "countries": [
            "DE"
          ],
          "rates": {
            "MARKETING": 0.1131,
            "UTILITY": 0.0456,
            "AUTHENTICATION": 0.0456,
            "SERVICE": 0.0456
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0456
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0433
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.041
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0388
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0365
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0342
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0456
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0433
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.041
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0388
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0365
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0342
              }
            ]
          }
        },
        {
          "name": "Hong Kong",
          "countries": [
            "HK"
          ],
          "rates": {
            "MARKETING": 0.0606,
            "UTILITY": 0.0216,
            "AUTHENTICATION": 0.0216,
            "SERVICE": 0.0216
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 150000,
                "rate": 0.0216
              },
              {
                "fromInclusive": 150001,
                "toInclusive": 1000000,
                "rate": 0.0205
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4000000,
                "rate": 0.0194
              },
              {
                "fromInclusive": 4000001,
                "toInclusive": 25000000,
                "rate": 0.0184
              },
              {
                "fromInclusive": 25000001,
                "toInclusive": 50000000,
                "rate": 0.0173
              },
              {
                "fromInclusive": 50000001,
                "toInclusive": null,
                "rate": 0.0162
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0216
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.0205
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.0194
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.0184
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0173
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.0162
              }
            ]
          }
        },
        {
          "name": "Hungary",
          "countries": [
            "HU"
          ],
          "rates": {
            "MARKETING": 0.0712,
            "UTILITY": 0.0289,
            "AUTHENTICATION": 0.0289,
            "SERVICE": 0.0289
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0289
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0275
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.026
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0246
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0231
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0217
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0289
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0275
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.026
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0246
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0231
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0217
              }
            ]
          }
        },
        {
          "name": "India",
          "countries": [
            "IN"
          ],
          "rates": {
            "MARKETING": 0.0099,
            "UTILITY": 0.0012,
            "AUTHENTICATION": 0.0012,
            "AUTHENTICATION_INTERNATIONAL": 0.0252,
            "SERVICE": 0.0012
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 25000000,
                "rate": 0.0012
              },
              {
                "fromInclusive": 25000001,
                "toInclusive": 50000000,
                "rate": 0.0011
              },
              {
                "fromInclusive": 50000001,
                "toInclusive": 100000000,
                "rate": 0.0011
              },
              {
                "fromInclusive": 100000001,
                "toInclusive": 200000000,
                "rate": 0.001
              },
              {
                "fromInclusive": 200000001,
                "toInclusive": 300000000,
                "rate": 0.0009
              },
              {
                "fromInclusive": 300000001,
                "toInclusive": null,
                "rate": 0.0008
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 750000,
                "rate": 0.0012
              },
              {
                "fromInclusive": 750001,
                "toInclusive": 15000000,
                "rate": 0.0011
              },
              {
                "fromInclusive": 15000001,
                "toInclusive": 20000000,
                "rate": 0.0011
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 50000000,
                "rate": 0.001
              },
              {
                "fromInclusive": 50000001,
                "toInclusive": 100000000,
                "rate": 0.0009
              },
              {
                "fromInclusive": 100000001,
                "toInclusive": null,
                "rate": 0.0008
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 750000,
                "rate": 0.0252
              },
              {
                "fromInclusive": 750001,
                "toInclusive": 15000000,
                "rate": 0.0237
              },
              {
                "fromInclusive": 15000001,
                "toInclusive": 20000000,
                "rate": 0.0222
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 50000000,
                "rate": 0.0207
              },
              {
                "fromInclusive": 50000001,
                "toInclusive": 100000000,
                "rate": 0.0192
              },
              {
                "fromInclusive": 100000001,
                "toInclusive": null,
                "rate": 0.0176
              }
            ]
          }
        },
        {
          "name": "Indonesia",
          "countries": [
            "ID"
          ],
          "rates": {
            "MARKETING": 0.0341,
            "UTILITY": 0.0208,
            "AUTHENTICATION": 0.0208,
            "AUTHENTICATION_INTERNATIONAL": 0.1129,
            "SERVICE": 0.0208
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 750000,
                "rate": 0.0208
              },
              {
                "fromInclusive": 750001,
                "toInclusive": 4000000,
                "rate": 0.0198
              },
              {
                "fromInclusive": 4000001,
                "toInclusive": 25000000,
                "rate": 0.0187
              },
              {
                "fromInclusive": 25000001,
                "toInclusive": 75000000,
                "rate": 0.0177
              },
              {
                "fromInclusive": 75000001,
                "toInclusive": 150000000,
                "rate": 0.0166
              },
              {
                "fromInclusive": 150000001,
                "toInclusive": null,
                "rate": 0.0156
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 750000,
                "rate": 0.0208
              },
              {
                "fromInclusive": 750001,
                "toInclusive": 2000000,
                "rate": 0.0198
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 6000000,
                "rate": 0.0187
              },
              {
                "fromInclusive": 6000001,
                "toInclusive": 30000000,
                "rate": 0.0177
              },
              {
                "fromInclusive": 30000001,
                "toInclusive": 60000000,
                "rate": 0.0166
              },
              {
                "fromInclusive": 60000001,
                "toInclusive": null,
                "rate": 0.0156
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 750000,
                "rate": 0.1129
              },
              {
                "fromInclusive": 750001,
                "toInclusive": 2000000,
                "rate": 0.1073
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 6000000,
                "rate": 0.1016
              },
              {
                "fromInclusive": 6000001,
                "toInclusive": 30000000,
                "rate": 0.096
              },
              {
                "fromInclusive": 30000001,
                "toInclusive": 60000000,
                "rate": 0.0903
              },
              {
                "fromInclusive": 60000001,
                "toInclusive": null,
                "rate": 0.0847
              }
            ]
          }
        },
        {
          "name": "Iraq",
          "countries": [
            "IQ"
          ],
          "rates": {
            "MARKETING": 0.0282,
            "UTILITY": 0.0065,
            "AUTHENTICATION": 0.0065,
            "AUTHENTICATION_INTERNATIONAL": 0.1055,
            "SERVICE": 0.0065
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0065
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0062
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0059
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0055
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0052
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0049
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0065
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0062
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0059
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0055
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0052
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0049
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.1055
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.1002
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.095
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0897
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0844
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0791
              }
            ]
          }
        },
        {
          "name": "Israel",
          "countries": [
            "IL"
          ],
          "rates": {
            "MARKETING": 0.0292,
            "UTILITY": 0.0044,
            "AUTHENTICATION": 0.0044,
            "SERVICE": 0.0044
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0044
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0042
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.004
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0037
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0035
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0033
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0044
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0042
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.004
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0037
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0035
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0033
              }
            ]
          }
        },
        {
          "name": "Italy",
          "countries": [
            "IT"
          ],
          "rates": {
            "MARKETING": 0.0658,
            "UTILITY": 0.0248,
            "AUTHENTICATION": 0.0248,
            "SERVICE": 0.0248
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0248
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0236
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0223
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0211
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0198
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0186
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0248
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0236
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0223
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0211
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0198
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0186
              }
            ]
          }
        },
        {
          "name": "Kazakhstan",
          "countries": [
            "KZ"
          ],
          "rates": {
            "MARKETING": 0.05,
            "UTILITY": 0.015,
            "AUTHENTICATION": 0.015,
            "AUTHENTICATION_INTERNATIONAL": 0.133,
            "SERVICE": 0.015
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 80000,
                "rate": 0.015
              },
              {
                "fromInclusive": 80001,
                "toInclusive": 750000,
                "rate": 0.0143
              },
              {
                "fromInclusive": 750001,
                "toInclusive": 2250000,
                "rate": 0.0135
              },
              {
                "fromInclusive": 2250001,
                "toInclusive": 3000000,
                "rate": 0.0128
              },
              {
                "fromInclusive": 3000001,
                "toInclusive": 6000000,
                "rate": 0.012
              },
              {
                "fromInclusive": 6000001,
                "toInclusive": null,
                "rate": 0.0113
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.015
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 500000,
                "rate": 0.0143
              },
              {
                "fromInclusive": 500001,
                "toInclusive": 2000000,
                "rate": 0.0135
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 5000000,
                "rate": 0.0128
              },
              {
                "fromInclusive": 5000001,
                "toInclusive": 10000000,
                "rate": 0.012
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": null,
                "rate": 0.0113
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.133
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 500000,
                "rate": 0.1264
              },
              {
                "fromInclusive": 500001,
                "toInclusive": 2000000,
                "rate": 0.1197
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 5000000,
                "rate": 0.1131
              },
              {
                "fromInclusive": 5000001,
                "toInclusive": 10000000,
                "rate": 0.1064
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": null,
                "rate": 0.0998
              }
            ]
          }
        },
        {
          "name": "Kuwait",
          "countries": [
            "KW"
          ],
          "rates": {
            "MARKETING": 0.0655,
            "UTILITY": 0.0363,
            "AUTHENTICATION": 0.0363,
            "AUTHENTICATION_INTERNATIONAL": 0.0989,
            "SERVICE": 0.0363
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0363
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0345
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0327
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0309
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.029
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0272
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0363
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0345
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0327
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0309
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.029
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0272
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0989
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.094
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.089
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0841
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0791
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0742
              }
            ]
          }
        },
        {
          "name": "Malaysia",
          "countries": [
            "MY"
          ],
          "rates": {
            "MARKETING": 0.0712,
            "UTILITY": 0.0116,
            "AUTHENTICATION": 0.0116,
            "AUTHENTICATION_INTERNATIONAL": 0.0346,
            "SERVICE": 0.0116
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 150000,
                "rate": 0.0116
              },
              {
                "fromInclusive": 150001,
                "toInclusive": 1000000,
                "rate": 0.011
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4000000,
                "rate": 0.0104
              },
              {
                "fromInclusive": 4000001,
                "toInclusive": 25000000,
                "rate": 0.0099
              },
              {
                "fromInclusive": 25000001,
                "toInclusive": 50000000,
                "rate": 0.0093
              },
              {
                "fromInclusive": 50000001,
                "toInclusive": null,
                "rate": 0.0087
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0116
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.011
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.0104
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.0099
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0093
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.0087
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0346
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.0329
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.0311
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.0294
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0277
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.026
              }
            ]
          }
        },
        {
          "name": "Mexico",
          "countries": [
            "MX"
          ],
          "rates": {
            "MARKETING": 0.0329,
            "UTILITY": 0.0071,
            "AUTHENTICATION": 0.0071,
            "SERVICE": 0.0071
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 1000000,
                "rate": 0.0071
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 5000000,
                "rate": 0.0067
              },
              {
                "fromInclusive": 5000001,
                "toInclusive": 10000000,
                "rate": 0.0064
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.006
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0057
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0053
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 250000,
                "rate": 0.0071
              },
              {
                "fromInclusive": 250001,
                "toInclusive": 1000000,
                "rate": 0.0067
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 3000000,
                "rate": 0.0064
              },
              {
                "fromInclusive": 3000001,
                "toInclusive": 5000000,
                "rate": 0.006
              },
              {
                "fromInclusive": 5000001,
                "toInclusive": 10000000,
                "rate": 0.0057
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": null,
                "rate": 0.0053
              }
            ]
          }
        },
        {
          "name": "Morocco",
          "countries": [
            "MA"
          ],
          "rates": {
            "MARKETING": 0.0342,
            "UTILITY": 0.019,
            "AUTHENTICATION": 0.019,
            "AUTHENTICATION_INTERNATIONAL": 0.0669,
            "SERVICE": 0.019
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.019
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0181
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0171
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0162
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0152
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0143
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.019
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0181
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0171
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0162
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0152
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0143
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0669
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0636
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0602
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0569
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0535
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0502
              }
            ]
          }
        },
        {
          "name": "Netherlands",
          "countries": [
            "NL"
          ],
          "rates": {
            "MARKETING": 0.1323,
            "UTILITY": 0.0414,
            "AUTHENTICATION": 0.0414,
            "SERVICE": 0.0414
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0414
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0393
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0373
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0352
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0331
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0311
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0414
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0393
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0373
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0352
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0331
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0311
              }
            ]
          }
        },
        {
          "name": "Nepal",
          "countries": [
            "NP"
          ],
          "rates": {
            "MARKETING": 0.0606,
            "UTILITY": 0.0028,
            "AUTHENTICATION": 0.0028,
            "AUTHENTICATION_INTERNATIONAL": 0.0932,
            "SERVICE": 0.0028
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 150000,
                "rate": 0.0028
              },
              {
                "fromInclusive": 150001,
                "toInclusive": 1000000,
                "rate": 0.0027
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4000000,
                "rate": 0.0025
              },
              {
                "fromInclusive": 4000001,
                "toInclusive": 25000000,
                "rate": 0.0024
              },
              {
                "fromInclusive": 25000001,
                "toInclusive": 50000000,
                "rate": 0.0022
              },
              {
                "fromInclusive": 50000001,
                "toInclusive": null,
                "rate": 0.0021
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0028
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.0027
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.0025
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.0024
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0022
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.0021
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0932
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.0885
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.0839
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.0792
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0746
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.0699
              }
            ]
          }
        },
        {
          "name": "Nigeria",
          "countries": [
            "NG"
          ],
          "rates": {
            "MARKETING": 0.0428,
            "UTILITY": 0.0056,
            "AUTHENTICATION": 0.0056,
            "AUTHENTICATION_INTERNATIONAL": 0.0622,
            "SERVICE": 0.0056
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0056
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0053
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.005
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0048
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0045
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0042
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0056
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0053
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.005
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0048
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0045
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0042
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0622
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0591
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.056
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0529
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0498
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0467
              }
            ]
          }
        },
        {
          "name": "Oman",
          "countries": [
            "OM"
          ],
          "rates": {
            "MARKETING": 0.0282,
            "UTILITY": 0.0204,
            "AUTHENTICATION": 0.0204,
            "AUTHENTICATION_INTERNATIONAL": 0.0495,
            "SERVICE": 0.0204
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0204
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0194
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0184
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0173
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0163
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0153
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0204
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0194
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0184
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0173
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0163
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0153
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0495
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.047
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0446
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0421
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0396
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0371
              }
            ]
          }
        },
        {
          "name": "Pakistan",
          "countries": [
            "PK"
          ],
          "rates": {
            "MARKETING": 0.0392,
            "UTILITY": 0.0125,
            "AUTHENTICATION": 0.0125,
            "AUTHENTICATION_INTERNATIONAL": 0.0622,
            "SERVICE": 0.0125
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 150000,
                "rate": 0.0125
              },
              {
                "fromInclusive": 150001,
                "toInclusive": 1000000,
                "rate": 0.0119
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4000000,
                "rate": 0.0113
              },
              {
                "fromInclusive": 4000001,
                "toInclusive": 25000000,
                "rate": 0.0106
              },
              {
                "fromInclusive": 25000001,
                "toInclusive": 50000000,
                "rate": 0.01
              },
              {
                "fromInclusive": 50000001,
                "toInclusive": null,
                "rate": 0.0094
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0125
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.0119
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.0113
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.0106
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.01
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.0094
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0622
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.0591
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.056
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.0529
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0498
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.0467
              }
            ]
          }
        },
        {
          "name": "Peru",
          "countries": [
            "PE"
          ],
          "rates": {
            "MARKETING": 0.0582,
            "UTILITY": 0.0249,
            "AUTHENTICATION": 0.0249,
            "SERVICE": 0.0249
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0249
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0237
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0224
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 15000000,
                "rate": 0.0212
              },
              {
                "fromInclusive": 15000001,
                "toInclusive": 30000000,
                "rate": 0.0199
              },
              {
                "fromInclusive": 30000001,
                "toInclusive": null,
                "rate": 0.0187
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 120000,
                "rate": 0.0249
              },
              {
                "fromInclusive": 120001,
                "toInclusive": 400000,
                "rate": 0.0237
              },
              {
                "fromInclusive": 400001,
                "toInclusive": 1000000,
                "rate": 0.0224
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 5000000,
                "rate": 0.0212
              },
              {
                "fromInclusive": 5000001,
                "toInclusive": 10000000,
                "rate": 0.0199
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": null,
                "rate": 0.0187
              }
            ]
          }
        },
        {
          "name": "Poland",
          "countries": [
            "PL"
          ],
          "rates": {
            "MARKETING": 0.0303,
            "UTILITY": 0.0101,
            "AUTHENTICATION": 0.0101,
            "SERVICE": 0.0101
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0101
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0096
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0091
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0086
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0081
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0076
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0101
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0096
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0091
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0086
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0081
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0076
              }
            ]
          }
        },
        {
          "name": "Qatar",
          "countries": [
            "QA"
          ],
          "rates": {
            "MARKETING": 0.0282,
            "UTILITY": 0.0099,
            "AUTHENTICATION": 0.0099,
            "SERVICE": 0.0099
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0099
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0094
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0089
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0084
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0079
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0074
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0099
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0094
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0089
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0084
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0079
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0074
              }
            ]
          }
        },
        {
          "name": "Romania",
          "countries": [
            "RO"
          ],
          "rates": {
            "MARKETING": 0.0712,
            "UTILITY": 0.0239,
            "AUTHENTICATION": 0.0239,
            "SERVICE": 0.0239
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0239
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0227
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0215
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0203
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0191
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0179
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0239
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0227
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0215
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0203
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0191
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0179
              }
            ]
          }
        },
        {
          "name": "Russia",
          "countries": [
            "RU"
          ],
          "rates": {
            "MARKETING": 0.0664,
            "UTILITY": 0.0331,
            "AUTHENTICATION": 0.0331,
            "SERVICE": 0.0331
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0331
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0314
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0298
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0281
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0265
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0248
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0331
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0314
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0298
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0281
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0265
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0248
              }
            ]
          }
        },
        {
          "name": "Saudi Arabia",
          "countries": [
            "SA"
          ],
          "rates": {
            "MARKETING": 0.0476,
            "UTILITY": 0.0088,
            "AUTHENTICATION": 0.0088,
            "AUTHENTICATION_INTERNATIONAL": 0.0495,
            "SERVICE": 0.0088
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0088
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0084
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0079
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0075
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.007
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0066
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0088
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0084
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0079
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0075
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.007
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0066
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0495
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.047
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0446
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0421
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0396
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0371
              }
            ]
          }
        },
        {
          "name": "Singapore",
          "countries": [
            "SG"
          ],
          "rates": {
            "MARKETING": 0.0606,
            "UTILITY": 0.0133,
            "AUTHENTICATION": 0.0133,
            "SERVICE": 0.0133
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 150000,
                "rate": 0.0133
              },
              {
                "fromInclusive": 150001,
                "toInclusive": 1000000,
                "rate": 0.0126
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4000000,
                "rate": 0.012
              },
              {
                "fromInclusive": 4000001,
                "toInclusive": 25000000,
                "rate": 0.0113
              },
              {
                "fromInclusive": 25000001,
                "toInclusive": 50000000,
                "rate": 0.0106
              },
              {
                "fromInclusive": 50000001,
                "toInclusive": null,
                "rate": 0.01
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0133
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.0126
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.012
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.0113
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0106
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.01
              }
            ]
          }
        },
        {
          "name": "South Africa",
          "countries": [
            "ZA"
          ],
          "rates": {
            "MARKETING": 0.0314,
            "UTILITY": 0.0079,
            "AUTHENTICATION": 0.0079,
            "AUTHENTICATION_INTERNATIONAL": 0.0166,
            "SERVICE": 0.0079
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0079
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0075
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0071
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0067
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0063
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0059
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0079
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0075
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0071
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0067
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0063
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0059
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0166
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0158
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0149
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0141
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0133
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0125
              }
            ]
          }
        },
        {
          "name": "Spain",
          "countries": [
            "ES"
          ],
          "rates": {
            "MARKETING": 0.0585,
            "UTILITY": 0.0166,
            "AUTHENTICATION": 0.0166,
            "SERVICE": 0.0166
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0166
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0158
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0149
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0141
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0133
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0125
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0166
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0158
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0149
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0141
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0133
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0125
              }
            ]
          }
        },
        {
          "name": "Sri Lanka",
          "countries": [
            "LK"
          ],
          "rates": {
            "MARKETING": 0.0606,
            "UTILITY": 0.0017,
            "AUTHENTICATION": 0.0017,
            "AUTHENTICATION_INTERNATIONAL": 0.1198,
            "SERVICE": 0.0017
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 150000,
                "rate": 0.0017
              },
              {
                "fromInclusive": 150001,
                "toInclusive": 1000000,
                "rate": 0.0016
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4000000,
                "rate": 0.0015
              },
              {
                "fromInclusive": 4000001,
                "toInclusive": 25000000,
                "rate": 0.0014
              },
              {
                "fromInclusive": 25000001,
                "toInclusive": 50000000,
                "rate": 0.0014
              },
              {
                "fromInclusive": 50000001,
                "toInclusive": null,
                "rate": 0.0013
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0017
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.0016
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.0015
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.0014
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0014
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.0013
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.1198
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.1138
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.1078
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.1018
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0958
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.0899
              }
            ]
          }
        },
        {
          "name": "Turkey",
          "countries": [
            "TR"
          ],
          "rates": {
            "MARKETING": 0.009,
            "UTILITY": 0.0007,
            "AUTHENTICATION": 0.0007,
            "SERVICE": 0.0007
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0007
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0007
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0006
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0006
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0006
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0005
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0007
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0007
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0006
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0006
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0006
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0005
              }
            ]
          }
        },
        {
          "name": "Ukraine",
          "countries": [
            "UA"
          ],
          "rates": {
            "MARKETING": 0.0712,
            "UTILITY": 0.0246,
            "AUTHENTICATION": 0.0246,
            "AUTHENTICATION_INTERNATIONAL": 0.0616,
            "SERVICE": 0.0246
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0246
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0234
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0221
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0209
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0197
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0185
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0246
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0234
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0221
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0209
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0197
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0185
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0616
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0585
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0554
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0524
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0493
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0462
              }
            ]
          }
        },
        {
          "name": "United Arab Emirates",
          "countries": [
            "AE"
          ],
          "rates": {
            "MARKETING": 0.0476,
            "UTILITY": 0.013,
            "AUTHENTICATION": 0.013,
            "AUTHENTICATION_INTERNATIONAL": 0.0421,
            "SERVICE": 0.013
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.013
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0124
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0117
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0111
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0104
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0098
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.013
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0124
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0117
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0111
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0104
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0098
              }
            ],
            "AUTHENTICATION_INTERNATIONAL": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0421
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.04
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0379
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0358
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0337
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0316
              }
            ]
          }
        },
        {
          "name": "United Kingdom",
          "countries": [
            "GB"
          ],
          "rates": {
            "MARKETING": 0.0526,
            "UTILITY": 0.0182,
            "AUTHENTICATION": 0.0182,
            "SERVICE": 0.0182
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0182
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0173
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0164
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0155
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0146
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0137
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0182
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0173
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0164
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0155
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0146
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0137
              }
            ]
          }
        },
        {
          "name": "North America",
          "countries": [
            "CA",
            "US"
          ],
          "rates": {
            "MARKETING": 0.0207,
            "UTILITY": 0.0028,
            "AUTHENTICATION": 0.0028,
            "SERVICE": 0.0028
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 80000,
                "rate": 0.0028
              },
              {
                "fromInclusive": 80001,
                "toInclusive": 750000,
                "rate": 0.0027
              },
              {
                "fromInclusive": 750001,
                "toInclusive": 2250000,
                "rate": 0.0025
              },
              {
                "fromInclusive": 2250001,
                "toInclusive": 3000000,
                "rate": 0.0024
              },
              {
                "fromInclusive": 3000001,
                "toInclusive": 6000000,
                "rate": 0.0022
              },
              {
                "fromInclusive": 6000001,
                "toInclusive": null,
                "rate": 0.0021
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0028
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 500000,
                "rate": 0.0027
              },
              {
                "fromInclusive": 500001,
                "toInclusive": 2000000,
                "rate": 0.0025
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 5000000,
                "rate": 0.0024
              },
              {
                "fromInclusive": 5000001,
                "toInclusive": 10000000,
                "rate": 0.0022
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": null,
                "rate": 0.0021
              }
            ]
          }
        },
        {
          "name": "Rest of Africa",
          "countries": [
            "DZ",
            "AO",
            "BJ",
            "BW",
            "BF",
            "BI",
            "CM",
            "TD",
            "CG",
            "ER",
            "ET",
            "GA",
            "GM",
            "GH",
            "GW",
            "CI",
            "KE",
            "LS",
            "LR",
            "LY",
            "MG",
            "MW",
            "ML",
            "MR",
            "MZ",
            "NA",
            "NE",
            "RW",
            "SN",
            "SL",
            "SO",
            "SS",
            "SD",
            "SZ",
            "TZ",
            "TG",
            "TN",
            "UG",
            "ZM",
            "ZW"
          ],
          "rates": {
            "MARKETING": 0.0186,
            "UTILITY": 0.0033,
            "AUTHENTICATION": 0.0033,
            "SERVICE": 0.0033
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0033
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0031
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.003
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0028
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0026
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0025
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0033
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0031
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.003
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0028
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0026
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0025
              }
            ]
          }
        },
        {
          "name": "Rest of Asia Pacific",
          "countries": [
            "AF",
            "AU",
            "KH",
            "CN",
            "JP",
            "LA",
            "MN",
            "NZ",
            "PG",
            "PH",
            "TW",
            "TJ",
            "TH",
            "TM",
            "UZ",
            "VN"
          ],
          "rates": {
            "MARKETING": 0.0697,
            "UTILITY": 0.0094,
            "AUTHENTICATION": 0.0094,
            "SERVICE": 0.0094
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 150000,
                "rate": 0.0094
              },
              {
                "fromInclusive": 150001,
                "toInclusive": 1000000,
                "rate": 0.0089
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4000000,
                "rate": 0.0085
              },
              {
                "fromInclusive": 4000001,
                "toInclusive": 25000000,
                "rate": 0.008
              },
              {
                "fromInclusive": 25000001,
                "toInclusive": 50000000,
                "rate": 0.0075
              },
              {
                "fromInclusive": 50000001,
                "toInclusive": null,
                "rate": 0.0071
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0094
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 300000,
                "rate": 0.0089
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 1000000,
                "rate": 0.0085
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 10000000,
                "rate": 0.008
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0075
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": null,
                "rate": 0.0071
              }
            ]
          }
        },
        {
          "name": "Rest of Central & Eastern Europe",
          "countries": [
            "AL",
            "AM",
            "AZ",
            "BY",
            "BG",
            "HR",
            "CZ",
            "GE",
            "GR",
            "LV",
            "LT",
            "MD",
            "MK",
            "RS",
            "SK",
            "SI"
          ],
          "rates": {
            "MARKETING": 0.0712,
            "UTILITY": 0.0175,
            "AUTHENTICATION": 0.0175,
            "SERVICE": 0.0175
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0175
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0166
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0158
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0149
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.014
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0131
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0175
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0166
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0158
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0149
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.014
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0131
              }
            ]
          }
        },
        {
          "name": "Rest of Latin America",
          "countries": [
            "BO",
            "CR",
            "DO",
            "EC",
            "SV",
            "GT",
            "HT",
            "HN",
            "JM",
            "NI",
            "PA",
            "PY",
            "PR",
            "UY",
            "VE"
          ],
          "rates": {
            "MARKETING": 0.0612,
            "UTILITY": 0.0094,
            "AUTHENTICATION": 0.0094,
            "SERVICE": 0.0094
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0094
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0089
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0085
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 15000000,
                "rate": 0.008
              },
              {
                "fromInclusive": 15000001,
                "toInclusive": 30000000,
                "rate": 0.0075
              },
              {
                "fromInclusive": 30000001,
                "toInclusive": null,
                "rate": 0.0071
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 120000,
                "rate": 0.0094
              },
              {
                "fromInclusive": 120001,
                "toInclusive": 400000,
                "rate": 0.0089
              },
              {
                "fromInclusive": 400001,
                "toInclusive": 1000000,
                "rate": 0.0085
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 5000000,
                "rate": 0.008
              },
              {
                "fromInclusive": 5000001,
                "toInclusive": 10000000,
                "rate": 0.0075
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": null,
                "rate": 0.0071
              }
            ]
          }
        },
        {
          "name": "Rest of Middle East",
          "countries": [
            "BH",
            "JO",
            "LB",
            "YE"
          ],
          "rates": {
            "MARKETING": 0.0324,
            "UTILITY": 0.0075,
            "AUTHENTICATION": 0.0075,
            "SERVICE": 0.0075
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0075
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0071
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0068
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0064
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.006
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0056
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0075
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0071
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0068
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0064
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.006
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0056
              }
            ]
          }
        },
        {
          "name": "Rest of Western Europe",
          "countries": [
            "AT",
            "BE",
            "DK",
            "FI",
            "IE",
            "NO",
            "PT",
            "SE",
            "CH"
          ],
          "rates": {
            "MARKETING": 0.049,
            "UTILITY": 0.0142,
            "AUTHENTICATION": 0.0142,
            "SERVICE": 0.0142
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0142
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 1000000,
                "rate": 0.0135
              },
              {
                "fromInclusive": 1000001,
                "toInclusive": 4500000,
                "rate": 0.0128
              },
              {
                "fromInclusive": 4500001,
                "toInclusive": 40000000,
                "rate": 0.0121
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": 80000000,
                "rate": 0.0114
              },
              {
                "fromInclusive": 80000001,
                "toInclusive": null,
                "rate": 0.0107
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 300000,
                "rate": 0.0142
              },
              {
                "fromInclusive": 300001,
                "toInclusive": 2000000,
                "rate": 0.0135
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 10000000,
                "rate": 0.0128
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": 20000000,
                "rate": 0.0121
              },
              {
                "fromInclusive": 20000001,
                "toInclusive": 40000000,
                "rate": 0.0114
              },
              {
                "fromInclusive": 40000001,
                "toInclusive": null,
                "rate": 0.0107
              }
            ]
          }
        },
        {
          "name": "Other",
          "countries": [],
          "rates": {
            "MARKETING": 0.05,
            "UTILITY": 0.0064,
            "AUTHENTICATION": 0.0064,
            "SERVICE": 0.0064
          },
          "tiers": {
            "UTILITY": [
              {
                "fromInclusive": 0,
                "toInclusive": 80000,
                "rate": 0.0064
              },
              {
                "fromInclusive": 80001,
                "toInclusive": 750000,
                "rate": 0.0061
              },
              {
                "fromInclusive": 750001,
                "toInclusive": 2250000,
                "rate": 0.0058
              },
              {
                "fromInclusive": 2250001,
                "toInclusive": 3000000,
                "rate": 0.0054
              },
              {
                "fromInclusive": 3000001,
                "toInclusive": 6000000,
                "rate": 0.0051
              },
              {
                "fromInclusive": 6000001,
                "toInclusive": null,
                "rate": 0.0048
              }
            ],
            "AUTHENTICATION": [
              {
                "fromInclusive": 0,
                "toInclusive": 100000,
                "rate": 0.0064
              },
              {
                "fromInclusive": 100001,
                "toInclusive": 500000,
                "rate": 0.0061
              },
              {
                "fromInclusive": 500001,
                "toInclusive": 2000000,
                "rate": 0.0058
              },
              {
                "fromInclusive": 2000001,
                "toInclusive": 5000000,
                "rate": 0.0054
              },
              {
                "fromInclusive": 5000001,
                "toInclusive": 10000000,
                "rate": 0.0051
              },
              {
                "fromInclusive": 10000001,
                "toInclusive": null,
                "rate": 0.0048
              }
            ]
          }
        }
      ]
    }
  ]
};
